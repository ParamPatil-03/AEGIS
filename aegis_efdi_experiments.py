"""
AEGIS: EFDI fit/evaluation and conformal-interval benchmark.
Produces the numbers for Tables VI, VII (inputs) and VIII of the paper.

Input 1 (EFDI): hourly DataFrame, DatetimeIndex, columns:
    Kp, Dst, Vsw, Bz, tec_SGOC, tec_IISC, tec_HYDE, tec_LCK4
Input 2 (conformal): arrays for train / calibration / test (see conformal_benchmark).
Usage:
    python aegis_efdi_experiments.py           # Runs real data pipeline if available, fallback to smoke
    python aegis_efdi_experiments.py --smoke   # Synthetic smoke test
    python aegis_efdi_experiments.py --real    # Runs on actual data/processed CSVs
"""

import sys
import os
import argparse
import numpy as np
import pandas as pd
from scipy.stats import pearsonr
from sklearn.linear_model import Ridge
from sklearn.model_selection import LeaveOneGroupOut

# ------------------------------------------------------------------ STATIONS & MAPPINGS
# Column mappings from AEGIS dataset to paper standard notation
TEC_COLS = ['tec_SGOC', 'tec_IISC', 'tec_HYDE', 'tec_LCK4']

REAL_TO_PAPER_COLS = {
    'kp_index': 'Kp',
    'dst_index': 'Dst',
    'solar_wind_speed': 'Vsw',
    'imf_bz': 'Bz',
    'tec_colombo': 'tec_SGOC',
    'tec_bangalore': 'tec_IISC',
    'tec_hyderabad': 'tec_HYDE',
    'tec_lucknow': 'tec_LCK4',
}

# ------------------------------------------------------------------ EFDI
def components(df, dphi_deg=20.0):
    """
    Computes EFDI triad:
      - Ey: Dawn-dusk Interplanetary Electric Field (mV/m)
      - G:  EIA Crest-to-trough Latitudinal Gradient (TECU / degree)
      - D:  3-hour Dst ring current decay rate |dDst/dt| (nT / hour)
    """
    Ey = -df.Vsw * df.Bz * 1e-3                       # mV/m
    G = (df.tec_LCK4 - df.tec_SGOC) / dphi_deg        # Eq. 6
    D = (df.Dst - df.Dst.shift(3)).abs() / 3.0        # |dDst/dt|, 3 h
    return pd.DataFrame({'e': Ey.abs(), 'g': G, 'd': D}, index=df.index)

def scale01(Z, ref):
    """Scales components to [0, 1] using 1st and 99th percentiles of reference distribution."""
    lo, hi = ref.quantile(.01), ref.quantile(.99)
    denom = hi - lo
    # Guard against zero-division
    denom = denom.replace(0, 1e-6)
    return ((Z - lo) / denom).clip(0, 1)

def tec_excursion(df):
    """
    Corridor-mean |TEC - quiet baseline|;
    baseline = same-hour median over quiet (Kp <= 3) days of previous 27 days.
    """
    tec = df[TEC_COLS].mean(axis=1)
    day, hr = tec.index.floor('D'), tec.index.hour
    M = tec.groupby([day, hr]).first().unstack()                  # days x 24
    
    # Fill any missing calendar days so rolling(27) corresponds to true solar rotation (27 days)
    full_idx = pd.date_range(M.index.min(), M.index.max(), freq='D')
    M = M.reindex(full_idx)
    
    quiet_series = df.Kp.groupby(day).max().reindex(full_idx) <= 3
    base = M.where(quiet_series, np.nan).shift(1).rolling(27, min_periods=5).median()
    
    # Back-fill quiet baseline for initial days if required
    base = base.bfill()
    
    b = pd.Series([base.at[d, h] if d in base.index else np.nan for d, h in zip(day, hr)], index=tec.index)
    return (tec - b).abs()

def storm_groups(df, dst_thr=-50, gap_h=72):
    """Assign every row to a storm epoch (for leave-one-storm-out CV)."""
    hit = df.index[df.Dst <= dst_thr]
    if len(hit) == 0:
        raise ValueError('No storm hours (Dst <= %s nT) in this period' % dst_thr)
    gap_td = np.timedelta64(gap_h, 'h')
    starts = [hit[0]] + [t for p, t in zip(hit[:-1], hit[1:]) if (t - p) > gap_td]
    if len(starts) == 1:
        # Single storm epoch
        return np.zeros(len(df), dtype=int), 1
    mids = [a + (b - a) / 2 for a, b in zip(starts[:-1], starts[1:])]
    return np.searchsorted(pd.DatetimeIndex(mids).values, df.index.values), len(starts)

def fit_efdi(df_tr, dphi_deg=20.0, lams=(0.01, 0.1, 1, 10)):
    """
    Fits EFDI non-negative Ridge weights using Leave-One-Storm-Out cross-validation.
    """
    Zr = components(df_tr, dphi_deg)
    Zs = scale01(Zr, Zr)
    y = tec_excursion(df_tr)
    ok = Zs.notna().all(axis=1) & y.notna()
    Zs, y = Zs[ok], y[ok]
    
    grp, n_ev = storm_groups(df_tr[ok])
    best = None
    
    if n_ev > 1:
        cv_splitter = LeaveOneGroupOut().split(Zs, y, grp)
    else:
        # Fallback to K-Fold if only 1 event
        from sklearn.model_selection import KFold
        cv_splitter = KFold(n_splits=min(5, len(y))).split(Zs, y)

    for lam in lams:
        pred = pd.Series(index=y.index, dtype=float)
        W = []
        for tr, te in LeaveOneGroupOut().split(Zs, y, grp) if n_ev > 1 else cv_splitter:
            m = Ridge(alpha=lam, positive=True).fit(Zs.iloc[tr], y.iloc[tr])
            pred.iloc[te] = m.predict(Zs.iloc[te])
            W.append(m.coef_)
        total_ss = ((y - y.mean()) ** 2).sum()
        r2 = 1.0 - ((y - pred) ** 2).sum() / (total_ss if total_ss > 0 else 1.0)
        if best is None or r2 > best['cv_r2']:
            best = dict(lam=lam, cv_r2=r2, w_mean=np.mean(W, 0), w_sd=np.std(W, 0))
            
    m = Ridge(alpha=best['lam'], positive=True).fit(Zs, y)
    best.update(w=m.coef_, b=m.intercept_, n_events=n_ev, ref=Zr)
    return best

def efdi_series(df, dphi_deg, fit):
    """Computes continuous EFDI values using fitted reference percentiles and weights."""
    Z = scale01(components(df, dphi_deg), fit['ref'])
    return pd.Series(Z.values @ fit['w'], index=df.index)

def lead_corr(pred, target, leads=(1, 3, 6)):
    """Computes lead Pearson correlation r at +1h, +3h, +6h forecast horizons."""
    out = {}
    for h in leads:
        d = pd.concat([pred, target.shift(-h)], axis=1).dropna()
        if len(d) > 2:
            out[f'r_+{h}h'] = pearsonr(d.iloc[:, 0], d.iloc[:, 1])[0]
        else:
            out[f'r_+{h}h'] = np.nan
    return out

def table_vi(df_tr, df_te, dphi_deg=20.0):
    """Produces Table VI: Lead correlation comparison against future TEC excursion."""
    fit = fit_efdi(df_tr, dphi_deg)
    dte = tec_excursion(df_te)
    efdi_te = efdi_series(df_te, dphi_deg, fit)
    
    rows = {
        'EFDI': lead_corr(efdi_te, dte),
        'Kp': lead_corr(df_te.Kp, dte),
        '|Dst|': lead_corr(df_te.Dst.abs(), dte)
    }
    print(f"Weights (w1_Ey, w2_G, w3_D) = {fit['w'].round(3)}")
    print(f"SD across CV folds           = {fit['w_sd'].round(3)}")
    print(f"Optimal Ridge lambda         = {fit['lam']}")
    print(f"CV R2 (EFDI)                 = {round(fit['cv_r2'], 3)}")
    print(f"Storm epochs identified      = {fit['n_events']}")
    
    df_table_vi = pd.DataFrame(rows).T
    return fit, df_table_vi

def efdi_sample_weight(efdi, efdi99, kappa=14):        # Eq. 10
    """Computes physical storm-severity training sample weight up to 15x."""
    return 1.0 + kappa * np.minimum(1.0, efdi / efdi99) ** 2

# ------------------------------------------------------------ CONFORMAL BENCHMARK
def scale_factor(kp, dst, vsw):                          # Eq. 11
    """Space-weather severity scale factor s(Kp, Dst, Vsw) >= 1.0."""
    return (
        1.0 
        + 0.55 * np.maximum(0.0, kp - 3.0) 
        + 0.025 * np.maximum(0.0, -dst - 25.0) 
        + 0.001 * np.maximum(0.0, vsw - 450.0)
    )

def _q(scores, alpha):
    """Conformal quantile with finite-sample (n+1)/n correction."""
    n = len(scores)
    return np.quantile(scores, min(1.0, np.ceil((n + 1) * (1.0 - alpha)) / n))

def _quantile_model(X, y, a):
    """Fits quantile regressor with quantile loss alpha."""
    try:
        from xgboost import XGBRegressor
        return XGBRegressor(
            objective='reg:quantileerror',
            quantile_alpha=a,
            n_estimators=300,
            max_depth=6,
            learning_rate=0.035,
            random_state=42
        ).fit(X, y)
    except Exception:
        from sklearn.ensemble import GradientBoostingRegressor
        return GradientBoostingRegressor(
            loss='quantile',
            alpha=a,
            n_estimators=200,
            max_depth=4,
            random_state=42
        ).fit(X, y)

def conformal_benchmark(tr, cal, te, storm_mask, alpha=0.05):
    """
    Evaluates Table VIII benchmark:
      1. Fixed +-1.96 sigma (Gaussian)
      2. Split conformal (Constant width)
      3. Storm-conditioned (Locally adaptive space-weather scale)
      4. CQR (Conformalized Quantile Regression)
    """
    rc = cal['y'] - cal['yhat']
    res = {}
    
    # 1. Fixed +- 1.96 sigma
    h = 1.96 * rc.std()
    res['Fixed +-1.96 sigma'] = (te['yhat'] - h, te['yhat'] + h)
    
    # 2. Split conformal
    q_split = _q(np.abs(rc), alpha)
    res['Split conformal'] = (te['yhat'] - q_split, te['yhat'] + q_split)
    
    # 3. Storm-conditioned (Eq. 11)
    q_storm = _q(np.abs(rc) / cal['s'], alpha)
    res['Storm-conditioned'] = (te['yhat'] - q_storm * te['s'], te['yhat'] + q_storm * te['s'])
    
    # 4. CQR (Conformalized Quantile Regression)
    lo_m = _quantile_model(tr['X'], tr['y'], alpha / 2.0)
    hi_m = _quantile_model(tr['X'], tr['y'], 1.0 - alpha / 2.0)
    lo_c = lo_m.predict(cal['X'])
    hi_c = hi_m.predict(cal['X'])
    q_cqr = _q(np.maximum(lo_c - cal['y'], cal['y'] - hi_c), alpha)
    res['CQR'] = (lo_m.predict(te['X']) - q_cqr, hi_m.predict(te['X']) + q_cqr)
    
    rows = {}
    for k, (lo, hi) in res.items():
        inside = (te['y'] >= lo) & (te['y'] <= hi)
        w = hi - lo
        rows[k] = {
            'cov_calm': 100.0 * inside[~storm_mask].mean() if (~storm_mask).sum() > 0 else np.nan,
            'cov_storm': 100.0 * inside[storm_mask].mean() if storm_mask.sum() > 0 else np.nan,
            'width_calm': w[~storm_mask].mean() if (~storm_mask).sum() > 0 else np.nan,
            'width_storm': w[storm_mask].mean() if storm_mask.sum() > 0 else np.nan
        }
    return pd.DataFrame(rows).T.round(2)

# ------------------------------------------------------------ RUN PIPELINES
def run_smoke():
    print("=" * 70)
    print("RUNNING AEGIS SYNTHETIC SMOKE TEST")
    print("=" * 70)
    rng = np.random.default_rng(0)
    idx = pd.date_range('2020-01-01', '2024-12-31 23:00', freq='h')
    n = len(idx)
    kp = np.clip(rng.gamma(1.0, 0.6, n) + (rng.random(n) < .004) * rng.random(n) * 6, 0, 9)
    dst = -14 * kp + rng.normal(0, 8, n)
    df = pd.DataFrame({
        'Kp': kp,
        'Dst': dst,
        'Vsw': 400 + 30 * kp + rng.normal(0, 40, n),
        'Bz': rng.normal(0, 3, n) - .5 * kp
    }, index=idx)
    
    diurnal = 30 + 20 * np.sin((np.asarray(idx.hour) - 6) / 24 * 2 * np.pi)
    for i, c in enumerate(TEC_COLS):
        df[c] = diurnal * (0.8 + .1 * i) + 2 * kp * rng.random(n) + rng.normal(0, 2, n)
        
    tr, te = df[:'2022'], df['2023':]
    print("\n--- TABLE VI: EFDI LEAD CORRELATION BENCHMARK (Synthetic) ---")
    fit, t6 = table_vi(tr, te, dphi_deg=20.0)
    print(t6.round(3))
    
    print("\n--- TABLE VIII: CONFORMAL INTERVAL BENCHMARK (Synthetic) ---")
    X = rng.normal(size=(n, 5))
    y = diurnal + 3 * kp + rng.normal(0, 3 + kp, n)
    yh = diurnal + 3 * kp
    s = scale_factor(kp, dst, df.Vsw.values)
    i1, i2 = int(n * .5), int(n * .6)
    
    D = lambda a, b: dict(X=X[a:b], y=y[a:b], yhat=yh[a:b] + rng.normal(0, 1, b - a), s=s[a:b])
    t8 = conformal_benchmark(D(0, i1), D(i1, i2), D(i2, n), storm_mask=kp[i2:] >= 5)
    print(t8)
    print("=" * 70)


def run_real():
    train_path = 'data/processed/train_data.csv'
    test_path = 'data/processed/test_data.csv'
    
    if not (os.path.exists(train_path) and os.path.exists(test_path)):
        print(f"Error: {train_path} or {test_path} not found. Running smoke test instead.")
        run_smoke()
        return

    print("=" * 70)
    print("RUNNING AEGIS REAL-DATA EXPERIMENTS ON PROCESSED DATASETS")
    print(f"Loading {train_path} & {test_path}...")
    print("=" * 70)
    
    df_train_raw = pd.read_csv(train_path)
    df_test_raw = pd.read_csv(test_path)
    
    # Process timestamps and set DatetimeIndex
    df_train_raw['timestamp'] = pd.to_datetime(df_train_raw['timestamp'])
    df_test_raw['timestamp'] = pd.to_datetime(df_test_raw['timestamp'])
    df_train_raw.set_index('timestamp', inplace=True)
    df_test_raw.set_index('timestamp', inplace=True)
    
    # Sort and remove duplicate indices if any
    df_train_raw = df_train_raw[~df_train_raw.index.duplicated(keep='first')].sort_index()
    df_test_raw = df_test_raw[~df_test_raw.index.duplicated(keep='first')].sort_index()
    
    # Map columns to paper standard names
    def prepare_df(raw):
        df_out = pd.DataFrame(index=raw.index)
        for real_col, paper_col in REAL_TO_PAPER_COLS.items():
            if real_col in raw.columns:
                df_out[paper_col] = raw[real_col].astype(float)
            else:
                raise KeyError(f"Expected column '{real_col}' not found in dataset.")
        return df_out

    tr_df = prepare_df(df_train_raw)
    te_df = prepare_df(df_test_raw)

    print(f"Train hours: {len(tr_df)} ({tr_df.index.min()} to {tr_df.index.max()})")
    print(f"Test hours:  {len(te_df)} ({te_df.index.min()} to {te_df.index.max()})")
    
    print("\n--- TABLE VI: EFDI LEAD CORRELATION BENCHMARK (Real Data) ---")
    fit, t6 = table_vi(tr_df, te_df, dphi_deg=20.0)
    print(t6.round(3))
    
    # Prepare Calibration & Conformal arrays
    print("\n--- TABLE VIII: CONFORMAL INTERVAL BENCHMARK (Real Data) ---")
    # Features for quantile model: Space weather indices + diurnal hour
    tr_df['hour'] = tr_df.index.hour
    te_df['hour'] = te_df.index.hour
    features = ['Kp', 'Dst', 'Vsw', 'Bz', 'hour']
    
    # Split train into train (80%) and calibration (20%)
    n_tr = len(tr_df)
    n_cal = int(n_tr * 0.2)
    cal_slice = tr_df.iloc[-n_cal:]
    tr_slice = tr_df.iloc[:-n_cal]
    
    # Target: Corridor-mean TEC
    y_tr = tr_slice[TEC_COLS].mean(axis=1).values
    y_cal = cal_slice[TEC_COLS].mean(axis=1).values
    y_te = te_df[TEC_COLS].mean(axis=1).values
    
    X_tr = tr_slice[features].values
    X_cal = cal_slice[features].values
    X_te = te_df[features].values
    
    # Fit base Ridge regression for yhat baseline
    base_reg = Ridge().fit(X_tr, y_tr)
    yhat_cal = base_reg.predict(X_cal)
    yhat_te = base_reg.predict(X_te)
    
    s_cal = scale_factor(cal_slice.Kp.values, cal_slice.Dst.values, cal_slice.Vsw.values)
    s_te = scale_factor(te_df.Kp.values, te_df.Dst.values, te_df.Vsw.values)
    
    storm_mask_te = te_df.Kp.values >= 5.0
    
    tr_dict = dict(X=X_tr, y=y_tr)
    cal_dict = dict(X=X_cal, y=y_cal, yhat=yhat_cal, s=s_cal)
    te_dict = dict(X=X_te, y=y_te, yhat=yhat_te, s=s_te)
    
    t8 = conformal_benchmark(tr_dict, cal_dict, te_dict, storm_mask=storm_mask_te)
    print(t8)
    print("=" * 70)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description="AEGIS EFDI & Conformal Benchmark")
    parser.add_argument('--smoke', action='store_true', help="Run synthetic smoke test")
    parser.add_argument('--real', action='store_true', help="Run on real processed dataset")
    args = parser.parse_args()
    
    if args.smoke:
        run_smoke()
    elif args.real:
        run_real()
    else:
        # Default behavior: run real data if available, else smoke
        if os.path.exists('data/processed/train_data.csv'):
            run_real()
        else:
            run_smoke()
