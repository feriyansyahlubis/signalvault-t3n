//! Unit tests for the risk-profile logic. Run natively: `cargo test`.
//! These tests never touch the host — they exercise `logic.rs` only.

use signalvault_risk_vault::logic::{
    evaluate, parse_profile, parse_rules, self_only_key, subject_key, CheckRules, RiskProfile,
    VaultError,
};

fn moderate() -> RiskProfile {
    RiskProfile {
        version: 1,
        max_position_pct: 2.0,
        max_leverage: 5.0,
        max_daily_loss_pct: 3.0,
        min_risk_reward: 1.5,
        blacklisted_pairs: vec!["ZECUSDT".to_string()],
        max_open_risk_pct: 6.0,
    }
}

fn profile_json() -> Vec<u8> {
    serde_json::to_vec(&moderate()).unwrap()
}

#[test]
fn valid_profile_parses() {
    assert_eq!(parse_profile(&profile_json()).unwrap(), moderate());
}

#[test]
fn profile_rejects_unknown_fields() {
    let mut v: serde_json::Value = serde_json::from_slice(&profile_json()).unwrap();
    v["surprise"] = serde_json::json!(1);
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&v).unwrap()),
        Err(VaultError::InvalidInput(_))
    ));
}

#[test]
fn profile_rejects_bad_ranges() {
    let mut bad = moderate();
    bad.version = 2;
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("version"))
    ));

    let mut bad = moderate();
    bad.max_leverage = 200.0;
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("max_leverage"))
    ));

    let mut bad = moderate();
    bad.max_open_risk_pct = 1.0; // below max_position_pct (2.0)
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("max_open_risk_pct"))
    ));

    let mut bad = moderate();
    bad.blacklisted_pairs = vec!["not a pair!!".to_string()];
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("blacklisted_pairs"))
    ));
}

#[test]
fn profile_normalises_blacklist() {
    let mut p = moderate();
    p.blacklisted_pairs = vec!["zecusdt".into(), "ZECUSDT".into(), " solusdt ".into()];
    let parsed = parse_profile(&serde_json::to_vec(&p).unwrap()).unwrap();
    assert_eq!(parsed.blacklisted_pairs, vec!["ZECUSDT", "SOLUSDT"]);
}

#[test]
fn keys_refuse_delegated_writes_and_missing_did() {
    let did = vec![0xde, 0xad, 0xbe, 0xef];
    assert_eq!(self_only_key(Some(&did), false).unwrap(), "deadbeef");
    assert_eq!(subject_key(Some(&did)).unwrap(), "deadbeef");
    assert!(matches!(
        self_only_key(Some(&did), true),
        Err(VaultError::NotSelfCall)
    ));
    assert!(matches!(self_only_key(None, false), Err(VaultError::MissingDid)));
    assert!(matches!(subject_key(None), Err(VaultError::MissingDid)));
    assert!(matches!(subject_key(Some(&[])), Err(VaultError::MissingDid)));
}

#[test]
fn rules_answer_only_what_is_asked() {
    let profile = moderate();
    let rules = CheckRules {
        position_pct: Some(1.0),
        leverage: Some(10.0),
        pair: Some("btcusdt".into()),
        risk_reward: Some(2.0),
        daily_loss_pct: None,
        open_risk_pct: None,
    };
    let answers = evaluate(&profile, &rules).unwrap();
    assert_eq!(answers["position_pct"], true); // 1.0 <= 2.0
    assert_eq!(answers["leverage"], false); // 10 > 5
    assert_eq!(answers["pair"], true); // BTCUSDT not blacklisted
    assert_eq!(answers["risk_reward"], true); // 2.0 >= 1.5
    assert_eq!(answers.len(), 4); // daily_loss_pct / open_risk_pct not asked
    assert!(answers.values().all(|v| *v) == false); // not all passed
}

#[test]
fn blacklist_blocks_pair_case_insensitively() {
    let profile = moderate();
    let rules = CheckRules {
        pair: Some("zecusdt".into()),
        ..Default::default()
    };
    let answers = evaluate(&profile, &rules).unwrap();
    assert_eq!(answers["pair"], false);
}

#[test]
fn boundary_values_pass() {
    let profile = moderate();
    let rules = CheckRules {
        position_pct: Some(2.0), // exactly at the cap
        leverage: Some(5.0),
        risk_reward: Some(1.5),
        daily_loss_pct: Some(3.0),
        open_risk_pct: Some(6.0),
        pair: Some("ETHUSDT".into()),
    };
    let answers = evaluate(&profile, &rules).unwrap();
    assert!(answers.values().all(|v| *v));
}

#[test]
fn empty_rules_and_bad_rule_values_fail_closed() {
    let profile = moderate();
    assert!(matches!(
        evaluate(&profile, &CheckRules::default()),
        Err(VaultError::NoRules)
    ));
    let rules = CheckRules {
        position_pct: Some(-1.0),
        ..Default::default()
    };
    assert!(matches!(
        evaluate(&profile, &rules),
        Err(VaultError::InvalidField("position_pct"))
    ));
    let rules = CheckRules {
        leverage: Some(0.5),
        ..Default::default()
    };
    assert!(matches!(
        evaluate(&profile, &rules),
        Err(VaultError::InvalidField("leverage"))
    ));
}

#[test]
fn parse_rules_rejects_unknown_keys() {
    let bad = br#"{"rules": {"position_pct": 1.0, "surprise": true}}"#;
    assert!(matches!(
        parse_rules(bad),
        Err(VaultError::InvalidInput(_))
    ));
    let ok = br#"{"rules": {"pair": "BTCUSDT", "leverage": 3}}"#;
    let rules = parse_rules(ok).unwrap();
    assert_eq!(rules.pair.as_deref(), Some("BTCUSDT"));
    assert_eq!(rules.leverage, Some(3.0));
}
