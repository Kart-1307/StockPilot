"""
Stage 4 Walk-Forward Machine Learning Engine (Python FastAPI).

Uses scikit-learn (LogisticRegression, RandomForestClassifier, GradientBoostingClassifier)
with strict chronological expanding-window walk-forward validation + forward-return embargo gap
to prevent look-ahead leakage. Evaluates Brier Skill Score, ROC-AUC, confusion matrix, and OOS accuracy.
"""

from __future__ import annotations

from typing import Any, Optional

import numpy as np
import pandas as pd


def _compute_rsi(series: pd.Series, period: int = 14) -> pd.Series:
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    return 100.0 - (100.0 / (1.0 + rs))


def _compute_atr(stock_df: pd.DataFrame, closes: pd.Series, period: int = 14) -> pd.Series:
    high = stock_df["High"].astype(float).reindex(closes.index).fillna(closes) if "High" in stock_df.columns else closes
    low = stock_df["Low"].astype(float).reindex(closes.index).fillna(closes) if "Low" in stock_df.columns else closes
    prev_close = closes.shift(1).fillna(closes)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()


def run_walk_forward_ml_python(
    stock_df: pd.DataFrame,
    benchmark_df: pd.DataFrame,
    horizon_days: int = 5,
    target_threshold_pct: float = 0.5,
) -> Optional[dict[str, Any]]:
    if stock_df is None or len(stock_df) < 160:
        return None

    close_col = "Adj Close" if "Adj Close" in stock_df.columns and stock_df["Adj Close"].notna().sum() > 140 else "Close"
    closes = stock_df[close_col].astype(float).dropna()
    if len(closes) < 160:
        return None

    volumes = (
        stock_df["Volume"].astype(float).reindex(closes.index).fillna(0.0).clip(lower=0.0)
        if "Volume" in stock_df.columns
        else pd.Series(0.0, index=closes.index)
    )
    highs = (
        stock_df["High"].astype(float).reindex(closes.index).fillna(closes)
        if "High" in stock_df.columns
        else closes
    )

    bench_col = "Adj Close" if benchmark_df is not None and "Adj Close" in benchmark_df.columns else "Close"
    bench_closes = (
        benchmark_df[bench_col].astype(float).reindex(closes.index).ffill()
        if benchmark_df is not None and not benchmark_df.empty
        else None
    )

    df = pd.DataFrame(index=closes.index)
    df["close"] = closes
    df["ret5"] = closes.pct_change(5)
    df["ret20"] = closes.pct_change(20)
    df["rsi14"] = (_compute_rsi(closes, 14) - 50.0) / 50.0
    ema20 = closes.ewm(span=20, adjust=False).mean()
    ema50 = closes.ewm(span=50, adjust=False).mean()
    ema200 = closes.ewm(span=200, adjust=False).mean()
    ema12 = closes.ewm(span=12, adjust=False).mean()
    ema26 = closes.ewm(span=26, adjust=False).mean()

    df["dist_ema20"] = (closes - ema20) / ema20
    df["dist_ema50"] = (closes - ema50) / ema50
    df["dist_ema200"] = (closes - ema200) / ema200
    df["vol20"] = closes.pct_change().rolling(20).std() * np.sqrt(252)

    sma20 = closes.rolling(20).mean()
    std20 = closes.rolling(20).std().replace(0, np.nan)
    df["z20"] = (closes - sma20) / std20
    df["macd_pct"] = (ema12 - ema26) / closes

    if bench_closes is not None:
        df["rs20"] = df["ret20"] - bench_closes.pct_change(20)
    else:
        df["rs20"] = 0.0

    # Causal volume, ATR, 52W proximity, Bollinger %B, skip-month momentum & deterministic trend flags
    vol_sum20 = volumes.rolling(20).sum()
    avg_vol20 = volumes.rolling(20).mean()
    df["vol_ratio20"] = ((volumes / avg_vol20.replace(0, np.nan)).fillna(1.0).clip(0.2, 4.0)) - 1.0

    signed_dir = np.sign(closes.diff().fillna(0.0))
    obv = (signed_dir * volumes).cumsum()
    df["obv_trend20"] = ((obv - obv.shift(20)) / vol_sum20.replace(0, np.nan)).fillna(0.0).clip(-1.0, 1.0)

    atr14 = _compute_atr(stock_df, closes, 14)
    df["atr_pct"] = (atr14 / closes).fillna(0.0)

    high252 = highs.rolling(252, min_periods=60).max()
    df["high_52w_prox"] = ((closes - high252) / high252.replace(0, np.nan)).fillna(0.0)

    bb_upper = sma20 + 2.0 * std20
    bb_lower = sma20 - 2.0 * std20
    df["bb_pct_b"] = (((closes - bb_lower) / (bb_upper - bb_lower).replace(0, np.nan)).fillna(0.5)) - 0.5

    df["mom_6_1m"] = ((closes.shift(21) - closes.shift(126)) / closes.shift(126).replace(0, np.nan)).fillna(0.0)
    df["above_ema50_flag"] = (closes > ema50).astype(float)
    df["macd_pos_flag"] = (ema12 > ema26).astype(float)

    stock_fwd = ((closes.shift(-horizon_days) - closes) / closes) * 100.0
    if bench_closes is not None:
        bench_fwd = ((bench_closes.shift(-horizon_days) - bench_closes) / bench_closes) * 100.0
        df["fwd_ret_pct"] = stock_fwd - bench_fwd.fillna(0.0)
    else:
        df["fwd_ret_pct"] = stock_fwd

    feature_cols = [
        "ret5", "ret20", "rsi14", "dist_ema20", "dist_ema50",
        "dist_ema200", "vol20", "z20", "macd_pct", "rs20",
        "vol_ratio20", "obv_trend20", "atr_pct", "high_52w_prox",
        "bb_pct_b", "mom_6_1m", "above_ema50_flag", "macd_pos_flag",
    ]
    valid = df.dropna(subset=feature_cols)
    if len(valid) < 100:
        return None

    latest_x = valid[feature_cols].iloc[-1:].values
    labeled = valid.dropna(subset=["fwd_ret_pct"])
    if len(labeled) < 80:
        return None

    X = labeled[feature_cols].values
    y = (labeled["fwd_ret_pct"].values > target_threshold_pct).astype(int)

    try:
        from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
        from sklearn.linear_model import LogisticRegression
        from sklearn.metrics import accuracy_score, brier_score_loss, confusion_matrix, roc_auc_score
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler
    except ImportError:
        return None

    n = len(X)
    folds = 4
    min_train = max(45, int(n * 0.48))
    fold_size = (n - min_train) // folds
    if fold_size < 10:
        return None

    all_probs: list[float] = []
    all_true: list[int] = []
    fold_details: list[dict[str, Any]] = []

    for f in range(folds):
        test_start = min_train + f * fold_size
        test_end = n if f == folds - 1 else min(n, test_start + fold_size)
        train_end = max(30, test_start - horizon_days)  # embargo gap
        X_tr, y_tr = X[:train_end], y[:train_end]
        X_te, y_te = X[test_start:test_end], y[test_start:test_end]
        if len(np.unique(y_tr)) < 2 or len(X_te) < 6:
            continue

        lr_pipe = make_pipeline(StandardScaler(), LogisticRegression(C=0.5, max_iter=300))
        rf_clf = RandomForestClassifier(n_estimators=80, max_depth=4, min_samples_leaf=8, random_state=42)
        gb_clf = GradientBoostingClassifier(n_estimators=50, max_depth=2, learning_rate=0.08, random_state=42)

        lr_pipe.fit(X_tr, y_tr)
        rf_clf.fit(X_tr, y_tr)
        gb_clf.fit(X_tr, y_tr)

        probs = (
            0.4 * lr_pipe.predict_proba(X_te)[:, 1]
            + 0.3 * rf_clf.predict_proba(X_te)[:, 1]
            + 0.3 * gb_clf.predict_proba(X_te)[:, 1]
        )
        preds = (probs >= 0.5).astype(int)

        all_probs.extend(probs.tolist())
        all_true.extend(y_te.tolist())
        fold_details.append(
            {
                "fold": f + 1,
                "trainSamples": int(len(X_tr)),
                "testSamples": int(len(X_te)),
                "accuracyPct": round(float(accuracy_score(y_te, preds)) * 100.0, 1),
                "brierScore": round(float(brier_score_loss(y_te, probs)), 3),
                "positiveRatePct": round(float(np.mean(y_te)) * 100.0, 1),
            }
        )

    if not all_probs:
        return None

    preds_all = [1 if p >= 0.5 else 0 for p in all_probs]
    oos_acc = round(float(accuracy_score(all_true, preds_all)) * 100.0, 1)
    oos_brier = round(float(brier_score_loss(all_true, all_probs)), 3)
    p_bar = float(np.mean(all_true))
    clim_brier = p_bar * (1.0 - p_bar)
    bss = round(1.0 - oos_brier / clim_brier, 3) if clim_brier > 1e-4 else 0.0

    roc_auc: Optional[float] = None
    if len(set(all_true)) == 2:
        roc_auc = round(float(roc_auc_score(all_true, all_probs)), 3)

    tn, fp, fn, tp = confusion_matrix(all_true, preds_all, labels=[0, 1]).ravel()
    cm_dict = {
        "tp": int(tp),
        "fp": int(fp),
        "tn": int(tn),
        "fn": int(fn),
        "precisionPct": round(float(tp / (tp + fp)) * 100.0, 1) if (tp + fp) > 0 else None,
        "recallPct": round(float(tp / (tp + fn)) * 100.0, 1) if (tp + fn) > 0 else None,
    }

    # Fit final ensemble on all labeled chronological history (same 0.40/0.30/0.30 weighting as OOS CV)
    final_lr = make_pipeline(StandardScaler(), LogisticRegression(C=0.5, max_iter=300)).fit(X, y)
    final_rf = RandomForestClassifier(n_estimators=80, max_depth=4, min_samples_leaf=8, random_state=42).fit(X, y)
    final_gb = GradientBoostingClassifier(n_estimators=50, max_depth=2, learning_rate=0.08, random_state=42).fit(X, y)

    p_lr = float(final_lr.predict_proba(latest_x)[0, 1])
    p_rf = float(final_rf.predict_proba(latest_x)[0, 1])
    p_gb = float(final_gb.predict_proba(latest_x)[0, 1])
    p_ens = 0.5 * p_rf + 0.5 * p_gb
    p_up = round(0.4 * p_lr + 0.3 * p_rf + 0.3 * p_gb, 3)

    passes = bss > 0.0 and (roc_auc is None or roc_auc >= 0.53) and len(all_true) >= 30
    return {
        "horizonDays": horizon_days,
        "targetThresholdPct": target_threshold_pct,
        "modelArchitecture": "Scikit-Learn Walk-Forward Ensemble (LogisticRegression + RandomForest + GradientBoosting)",
        "samplesEvaluated": int(len(X)),
        "probPositive": p_up,
        "probNegative": round(1.0 - p_up, 3),
        "logisticProbPositive": round(p_lr, 3),
        "ensembleProbPositive": round(p_ens, 3),
        "validation": {
            "folds": len(fold_details),
            "outOfSampleAccuracyPct": oos_acc,
            "baselineUpRatePct": round(p_bar * 100.0, 1),
            "brierScore": oos_brier,
            "brierSkillScore": bss,
            "rocAuc": roc_auc,
            "confusionMatrix": cm_dict,
            "calibrationStatus": "Calibrated" if passes and bss >= 0.025 and (roc_auc or 0.0) >= 0.56 else ("Moderate" if passes else "Low Signal / Noisy"),
            "foldDetails": fold_details,
        },
        "passesQualityGate": passes,
    }
