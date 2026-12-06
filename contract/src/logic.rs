//! SignalVault risk-profile logic — pure, host-free, unit-testable.
//!
//! A user seals a [`RiskProfile`] in the enclave with `store`. The agent
//! never sees any of its numbers: `check` takes a candidate trade's
//! parameters and answers each rule with `true` / `false` only.
//!
//! `check` can also COMMIT risk: with `commit_risk_pct` in the rules (and
//! a `day` in the envelope) the enclave books the amount into the day's
//! cumulative total for that DID — decision and booking in the same call,
//! so a rejected commit never books anything and the agent cannot
//! approve-then-overspend. The budget itself (`max_daily_risk_pct`) is
//! part of the sealed profile.
//!
//! Rules are evaluated against the profile that belongs to the DID the
//! call acts for (`calling_user_did`), never a DID taken from the input.
//!
//! Validation errors name the FIELD, never the value.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

/// A user's private trading risk profile.
///
/// All percentages are percent-of-account (0–100). `min_risk_reward` is a
/// ratio (e.g. 1.5 = the trade must risk 1 to make at least 1.5).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RiskProfile {
    /// Schema version. Must be 1.
    pub version: u32,
    /// Max percent of the account risked on a single trade.
    pub max_position_pct: f64,
    /// Max leverage allowed.
    pub max_leverage: f64,
    /// Max percent of the account allowed to be lost in one day.
    pub max_daily_loss_pct: f64,
    /// Minimum risk:reward a trade must offer.
    pub min_risk_reward: f64,
    /// Pairs the user never wants to trade (e.g. `["ZECUSDT"]`).
    #[serde(default)]
    pub blacklisted_pairs: Vec<String>,
    /// Max total percent of the account at risk across all open trades.
    pub max_open_risk_pct: f64,
    /// Optional daily risk budget: max total percent of the account that
    /// may be *committed* (booked) through `check` calls in one UTC day.
    /// Absent (`None`) means no daily budget is enforced — a commit is
    /// then a no-op that always answers `true`. When present it must be
    /// at least `max_position_pct`, otherwise no single trade could ever
    /// be booked. Old v1 profiles (without this field) still parse.
    #[serde(default)]
    pub max_daily_risk_pct: Option<f64>,
}

/// The rules a `check` call asks about. Only the rules present are
/// answered; every field is optional. A candidate trade is described by
/// the numbers below — the agent proposes them, the enclave judges them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckRules {
    /// Candidate position size, percent of account.
    #[serde(default)]
    pub position_pct: Option<f64>,
    /// Candidate leverage.
    #[serde(default)]
    pub leverage: Option<f64>,
    /// Candidate pair, e.g. `"BTCUSDT"`.
    #[serde(default)]
    pub pair: Option<String>,
    /// Candidate trade's risk:reward.
    #[serde(default)]
    pub risk_reward: Option<f64>,
    /// Account loss so far today, percent of account.
    #[serde(default)]
    pub daily_loss_pct: Option<f64>,
    /// Total percent of account that would be at risk if this trade opens.
    #[serde(default)]
    pub open_risk_pct: Option<f64>,
    /// Risk to BOOK in the enclave for this trade, percent of account.
    /// When present, `check` becomes a commit: if every rule passes AND
    /// the daily budget allows it, the amount is added to today's
    /// cumulative booked risk (stored in-enclave, per DID per day) and
    /// the new rule `daily_risk` answers `true`. A rejected commit books
    /// nothing. Requires `day` in the check envelope.
    #[serde(default)]
    pub commit_risk_pct: Option<f64>,
}

/// Errors. They name the field, never the value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultError {
    /// No risk profile stored for this DID yet.
    NoRecord,
    /// Stored bytes do not parse as a RiskProfile.
    CorruptRecord,
    /// `store`/`forget` called on a delegated (agent) call.
    NotSelfCall,
    /// The host did not supply a calling-user DID.
    MissingDid,
    /// Input JSON is missing or malformed.
    InvalidInput(&'static str),
    /// A field failed validation.
    InvalidField(&'static str),
    /// `check` was asked no rules at all.
    NoRules,
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VaultError::NoRecord => write!(f, "no risk profile stored for this user"),
            VaultError::CorruptRecord => write!(f, "stored risk profile is corrupt"),
            VaultError::NotSelfCall => {
                write!(f, "only the user themself may write their own profile")
            }
            VaultError::MissingDid => write!(f, "missing calling user did"),
            VaultError::InvalidInput(what) => write!(f, "invalid input: {what}"),
            VaultError::InvalidField(field) => write!(f, "invalid field: {field}"),
            VaultError::NoRules => write!(f, "no rules asked"),
        }
    }
}

impl std::error::Error for VaultError {}

/// Key a profile by the caller's DID, hex-encoded. Used for `store` and
/// `forget`: refuses delegated calls, so only the user writes their own row.
pub fn self_only_key(
    calling_user_did: Option<&[u8]>,
    is_delegated: bool,
) -> Result<String, VaultError> {
    if is_delegated {
        return Err(VaultError::NotSelfCall);
    }
    subject_key(calling_user_did)
}

/// Key a profile by the DID the call acts for. Used for `check`: on an
/// agent's call this is the customer who granted it — the agent cannot
/// name anyone else.
pub fn subject_key(calling_user_did: Option<&[u8]>) -> Result<String, VaultError> {
    match calling_user_did {
        Some(did) if !did.is_empty() => Ok(hex::encode(did)),
        _ => Err(VaultError::MissingDid),
    }
}

/// Parse + validate a `store` body (raw JSON bytes) into a [`RiskProfile`].
pub fn parse_profile(bytes: &[u8]) -> Result<RiskProfile, VaultError> {
    let mut profile: RiskProfile = serde_json::from_slice(bytes)
        .map_err(|_| VaultError::InvalidInput("profile is not valid JSON"))?;
    validate_profile(&mut profile)?;
    Ok(profile)
}

fn check_range(value: f64, field: &'static str, min: f64, max: f64) -> Result<(), VaultError> {
    if !value.is_finite() || value < min || value > max {
        return Err(VaultError::InvalidField(field));
    }
    Ok(())
}

fn validate_profile(profile: &mut RiskProfile) -> Result<(), VaultError> {
    if profile.version != 1 {
        return Err(VaultError::InvalidField("version"));
    }
    check_range(profile.max_position_pct, "max_position_pct", 0.0, 100.0)?;
    // Strictly positive: a zero cap would forbid every trade, which is
    // almost certainly a mistake, not an intent.
    if profile.max_position_pct <= 0.0 {
        return Err(VaultError::InvalidField("max_position_pct"));
    }
    check_range(profile.max_leverage, "max_leverage", 1.0, 125.0)?;
    check_range(profile.max_daily_loss_pct, "max_daily_loss_pct", 0.0, 100.0)?;
    if profile.max_daily_loss_pct <= 0.0 {
        return Err(VaultError::InvalidField("max_daily_loss_pct"));
    }
    check_range(profile.min_risk_reward, "min_risk_reward", 0.0, 20.0)?;
    if profile.min_risk_reward <= 0.0 {
        return Err(VaultError::InvalidField("min_risk_reward"));
    }
    check_range(profile.max_open_risk_pct, "max_open_risk_pct", 0.0, 100.0)?;
    if profile.max_open_risk_pct <= 0.0 {
        return Err(VaultError::InvalidField("max_open_risk_pct"));
    }
    if profile.max_open_risk_pct < profile.max_position_pct {
        return Err(VaultError::InvalidField("max_open_risk_pct"));
    }
    if let Some(cap) = profile.max_daily_risk_pct {
        check_range(cap, "max_daily_risk_pct", 0.0, 100.0)?;
        if cap <= 0.0 {
            return Err(VaultError::InvalidField("max_daily_risk_pct"));
        }
        // A budget below one trade's size could never admit a commit.
        if cap < profile.max_position_pct {
            return Err(VaultError::InvalidField("max_daily_risk_pct"));
        }
    }
    // Normalise the blacklist to upper-case, de-duplicated, and validate
    // the shape (letters/digits, 3–20 chars, e.g. BTCUSDT, XAUUSD).
    let mut pairs: Vec<String> = Vec::with_capacity(profile.blacklisted_pairs.len());
    for raw in &profile.blacklisted_pairs {
        let pair = raw.trim().to_ascii_uppercase();
        if pair.len() < 3
            || pair.len() > 20
            || !pair.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err(VaultError::InvalidField("blacklisted_pairs"));
        }
        if !pairs.contains(&pair) {
            pairs.push(pair);
        }
    }
    profile.blacklisted_pairs = pairs;
    Ok(())
}

/// A `check` request: the rules to answer, plus the UTC day the call
/// belongs to. The day is only required when the call commits risk
/// (books it into the daily budget); pure yes/no checks need no day.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CheckRequest {
    pub rules: CheckRules,
    /// UTC day as `YYYY-MM-DD`, e.g. `"2026-12-07"`.
    pub day: Option<String>,
}

/// A day's booked risk for one DID, as stored in the `risk-usage` map.
/// `day` is the same `YYYY-MM-DD` string used as the row's key suffix.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DailyUsage {
    pub day: String,
    pub cumulative_risk_pct: f64,
}

/// Validate a `YYYY-MM-DD` day string (shape + plausible month/day only;
/// the enclave has no calendar — the caller supplies the day and the
/// server uses UTC).
pub fn valid_day(day: &str) -> bool {
    let b = day.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    if !b.iter().enumerate().all(|(i, c)| {
        i == 4 || i == 7 || c.is_ascii_digit()
    }) {
        return false;
    }
    let month: u32 = day[5..7].parse().unwrap_or(0);
    let dom: u32 = day[8..10].parse().unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&dom)
}

/// Parse a `check` body: `{ "rules": { ... }, "day": "YYYY-MM-DD"? }`.
pub fn parse_rules(bytes: &[u8]) -> Result<CheckRequest, VaultError> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct CheckInput {
        rules: CheckRules,
        #[serde(default)]
        day: Option<String>,
    }
    let input: CheckInput =
        serde_json::from_slice(bytes).map_err(|_| VaultError::InvalidInput("rules"))?;
    if let Some(day) = &input.day {
        if !valid_day(day) {
            return Err(VaultError::InvalidField("day"));
        }
    }
    // A commit books risk into a per-day bucket — without a day the call
    // cannot be bucketed, so it fails closed instead of booking nowhere.
    if input.rules.commit_risk_pct.is_some() && input.day.is_none() {
        return Err(VaultError::InvalidInput("day"));
    }
    Ok(CheckRequest { rules: input.rules, day: input.day })
}

/// Parse a stored daily-usage row.
pub fn parse_usage(bytes: &[u8]) -> Result<DailyUsage, VaultError> {
    serde_json::from_slice(bytes).map_err(|_| VaultError::CorruptRecord)
}

/// Decide a commit against the daily budget — pure, unit-testable.
///
/// Returns `(within_cap, new_cumulative)`:
/// - No budget in the profile → `(true, cumulative)` — nothing to book.
/// - `commit` invalid (not finite, <= 0) → `InvalidField("commit_risk_pct")`.
/// - Over budget → `(false, cumulative)` — the cumulative is UNCHANGED,
///   so a rejected commit never books risk.
/// - Within budget → `(true, cumulative + commit)`.
pub fn apply_commit(
    profile: &RiskProfile,
    cumulative_risk_pct: f64,
    commit_risk_pct: f64,
) -> Result<(bool, f64), VaultError> {
    if !commit_risk_pct.is_finite() || commit_risk_pct <= 0.0 {
        return Err(VaultError::InvalidField("commit_risk_pct"));
    }
    let cap = match profile.max_daily_risk_pct {
        Some(cap) => cap,
        None => return Ok((true, cumulative_risk_pct)),
    };
    let new_total = cumulative_risk_pct + commit_risk_pct;
    if new_total <= cap {
        Ok((true, new_total))
    } else {
        Ok((false, cumulative_risk_pct))
    }
}

/// Answer every rule present. Only the rules asked are answered.
/// Unknown rule keys are rejected at parse time (`deny_unknown_fields`).
/// An empty rule set is an error — an empty check is meaningless and
/// failing closed is safer than answering "all true" vacuously.
pub fn evaluate(profile: &RiskProfile, rules: &CheckRules) -> Result<BTreeMap<String, bool>, VaultError> {
    let mut answers: BTreeMap<String, bool> = BTreeMap::new();

    if let Some(v) = rules.position_pct {
        if !v.is_finite() || v < 0.0 {
            return Err(VaultError::InvalidField("position_pct"));
        }
        answers.insert("position_pct".to_string(), v <= profile.max_position_pct);
    }
    if let Some(v) = rules.leverage {
        if !v.is_finite() || v < 1.0 {
            return Err(VaultError::InvalidField("leverage"));
        }
        answers.insert("leverage".to_string(), v <= profile.max_leverage);
    }
    if let Some(pair) = &rules.pair {
        let pair = pair.trim().to_ascii_uppercase();
        if pair.is_empty() {
            return Err(VaultError::InvalidField("pair"));
        }
        answers.insert(
            "pair".to_string(),
            !profile.blacklisted_pairs.iter().any(|b| b == &pair),
        );
    }
    if let Some(v) = rules.risk_reward {
        if !v.is_finite() || v <= 0.0 {
            return Err(VaultError::InvalidField("risk_reward"));
        }
        answers.insert("risk_reward".to_string(), v >= profile.min_risk_reward);
    }
    if let Some(v) = rules.daily_loss_pct {
        if !v.is_finite() || v < 0.0 {
            return Err(VaultError::InvalidField("daily_loss_pct"));
        }
        answers.insert(
            "daily_loss_pct".to_string(),
            v <= profile.max_daily_loss_pct,
        );
    }
    if let Some(v) = rules.open_risk_pct {
        if !v.is_finite() || v < 0.0 {
            return Err(VaultError::InvalidField("open_risk_pct"));
        }
        answers.insert("open_risk_pct".to_string(), v <= profile.max_open_risk_pct);
    }

    if answers.is_empty() {
        return Err(VaultError::NoRules);
    }
    Ok(answers)
}
