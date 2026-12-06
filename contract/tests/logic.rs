//! Unit tests for the risk-profile logic. Run natively: `cargo test`.
//! These tests never touch the host — they exercise `logic.rs` only.

use signalvault_risk_vault::logic::{
    apply_commit, evaluate, parse_profile, parse_rules, self_only_key, subject_key,
    valid_day, CheckRules, RiskProfile, VaultError,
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
        max_daily_risk_pct: Some(4.0),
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
        commit_risk_pct: None,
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
        commit_risk_pct: None,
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
    let req = parse_rules(ok).unwrap();
    assert_eq!(req.rules.pair.as_deref(), Some("BTCUSDT"));
    assert_eq!(req.rules.leverage, Some(3.0));
    assert_eq!(req.day, None);
}

#[test]
fn old_v1_profile_without_daily_budget_still_parses() {
    // Backward compatibility: profiles stored before v0.2.0 have no
    // max_daily_risk_pct field — they must keep working (no budget).
    let old = br#"{"version":1,"max_position_pct":2.0,"max_leverage":5.0,"max_daily_loss_pct":3.0,"min_risk_reward":1.5,"blacklisted_pairs":[],"max_open_risk_pct":6.0}"#;
    let p = parse_profile(old).unwrap();
    assert_eq!(p.max_daily_risk_pct, None);
    assert_eq!(p.max_position_pct, 2.0);
}

#[test]
fn daily_budget_validation() {
    // Below one trade's size: could never admit a commit.
    let mut bad = moderate();
    bad.max_daily_risk_pct = Some(1.0);
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("max_daily_risk_pct"))
    ));
    // Above 100% of the account: meaningless.
    let mut bad = moderate();
    bad.max_daily_risk_pct = Some(101.0);
    assert!(matches!(
        parse_profile(&serde_json::to_vec(&bad).unwrap()),
        Err(VaultError::InvalidField("max_daily_risk_pct"))
    ));
    // Exactly one trade's size is fine.
    let mut ok = moderate();
    ok.max_daily_risk_pct = Some(2.0);
    assert!(parse_profile(&serde_json::to_vec(&ok).unwrap()).is_ok());
}

#[test]
fn day_validation() {
    assert!(valid_day("2026-12-07"));
    assert!(!valid_day("2026-13-07")); // month 13
    assert!(!valid_day("2026-12-32")); // day 32
    assert!(!valid_day("2026/12/07"));
    assert!(!valid_day("2026-12-7"));
    assert!(!valid_day(""));
}

#[test]
fn commit_requires_a_day() {
    let no_day = br#"{"rules": {"commit_risk_pct": 1.0}}"#;
    assert!(matches!(
        parse_rules(no_day),
        Err(VaultError::InvalidInput("day"))
    ));
    let bad_day = br#"{"rules": {"commit_risk_pct": 1.0}, "day": "07-12-2026"}"#;
    assert!(matches!(
        parse_rules(bad_day),
        Err(VaultError::InvalidField("day"))
    ));
    let ok = br#"{"rules": {"commit_risk_pct": 1.0}, "day": "2026-12-07"}"#;
    let req = parse_rules(ok).unwrap();
    assert_eq!(req.day.as_deref(), Some("2026-12-07"));
    assert_eq!(req.rules.commit_risk_pct, Some(1.0));
}

#[test]
fn apply_commit_accumulates_and_blocks_at_cap() {
    let profile = moderate(); // daily budget 4.0
    // First trade books 1.0 of 4.0.
    let (within, total) = apply_commit(&profile, 0.0, 1.0).unwrap();
    assert!(within);
    assert_eq!(total, 1.0);
    // Second trade books up to 3.0 more — exactly at the cap is allowed.
    let (within, total) = apply_commit(&profile, 1.0, 3.0).unwrap();
    assert!(within);
    assert_eq!(total, 4.0);
    // One more percent would exceed the cap: rejected, total UNCHANGED.
    let (within, total) = apply_commit(&profile, 4.0, 1.0).unwrap();
    assert!(!within);
    assert_eq!(total, 4.0);
    // A fresh day starts from zero again (the caller keys by day).
    let (within, total) = apply_commit(&profile, 0.0, 4.0).unwrap();
    assert!(within);
    assert_eq!(total, 4.0);
}

#[test]
fn apply_commit_without_budget_is_a_noop_pass() {
    let mut profile = moderate();
    profile.max_daily_risk_pct = None;
    let (within, total) = apply_commit(&profile, 0.0, 50.0).unwrap();
    assert!(within);
    assert_eq!(total, 0.0); // nothing booked without a budget
}

#[test]
fn apply_commit_rejects_bad_amounts() {
    let profile = moderate();
    assert!(matches!(
        apply_commit(&profile, 0.0, 0.0),
        Err(VaultError::InvalidField("commit_risk_pct"))
    ));
    assert!(matches!(
        apply_commit(&profile, 0.0, -1.0),
        Err(VaultError::InvalidField("commit_risk_pct"))
    ));
    assert!(matches!(
        apply_commit(&profile, 0.0, f64::NAN),
        Err(VaultError::InvalidField("commit_risk_pct"))
    ));
}
