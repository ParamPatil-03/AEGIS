<div align="center">
  <h1>AEGIS</h1>
  <h3>Space Weather & GNSS Positioning Error Forecasting System</h3>
  <p>
    <strong>A real-time AI-powered system that forecasts GPS/GNSS positioning errors caused by space weather events over the Indian subcontinent.</strong>
  </p>
</div>

---

## 📖 Table of Contents
1. [Overview](#-overview)
2. [Key Features](#-key-features)
3. [Architecture & Models](#-architecture--models)
4. [Results](#-results)
5. [Data & Evaluation](#-data--evaluation)
6. [Limitations / Status](#-limitations--status)
7. [Monitored Stations](#-monitored-stations)
8. [Data Sources](#-data-sources)
9. [System Requirements](#-system-requirements)
10. [Installation & Setup](#-installation--setup)
11. [Usage & Dashboard Guide](#-usage--dashboard-guide)
12. [API Documentation](#-api-documentation)
13. [Project Structure](#-project-structure)
14. [Troubleshooting](#-troubleshooting)
15. [License & Copyright](#-license--copyright)
16. [Contact](#-contact)

---

## 🔭 Overview

**AEGIS (Advanced Early-warning GNSS Ionospheric System)** is a local, AI-based tool that tries to forecast how much ionospheric disturbance—driven by solar activity—will degrade GPS/GNSS positioning accuracy over four ground stations in the Indian subcontinent.

The system trains on years of historical Total Electron Content (TEC) data and solar-wind/geomagnetic indices. At runtime it pulls live space-weather telemetry and produces **1-hour, 3-hour, and 6-hour ahead TEC forecasts**, which are then converted to estimated positioning error in metres using a standard ionospheric mapping formula. Results are displayed on a local web dashboard with uncertainty bands.

This is a research and demonstration project. It is not certified for navigation, aviation, or any safety-critical use.

---

## ✨ Key Features

- **Real-Time Data Ingestion:** Automatically streams live telemetry from NOAA SWPC and ACE satellites (Kp index, IMF Bz, solar wind speed, X-ray flux, proton flux).
- **Hybrid AI Forecasting:** Uses 24 dedicated models (AttentionBiLSTM + XGBoost) across 4 stations and 3 forecast horizons.
- **Conformal Prediction:** Provides uncertainty bands (confidence intervals) for every forecast, calibrated on a held-out validation set.
- **Interactive 3D Dashboard:** Features an animated WebGL globe, real-time space weather alerts, interactive charts (Chart.js), and dynamic GPS error gauges.
- **Historical Replay Mode:** Allows users to simulate past severe geomagnetic storms (e.g., March 2023 G4 storm, May 2024 G5 storm) to analyze system performance.
- **Local & Private:** Runs entirely on your local machine with zero cloud dependency.
- **FastAPI Backend:** Async Python backend for low-latency inference.

---

## 🧠 Architecture & Models

AEGIS uses a two-stage modeling pipeline:

1. **Data Acquisition:** Live telemetry is ingested continuously by a background thread in the FastAPI server. Missing data points are imputed on the fly.
2. **Feature Engineering:** Raw solar parameters are transformed into time-series sequences, including diurnal/seasonal harmonics, Equatorial Ionization Anomaly (EIA) fountain gradients, and lagged derivatives of geomagnetic indices.
3. **Deep Learning (AttentionBiLSTM):** A bidirectional LSTM with a temporal attention mechanism captures complex dependencies in the solar-wind sequence. The attention layer helps the model weight critical moments such as sudden jumps in X-ray flux or sharp Dst drops.
4. **Gradient Boosting (XGBoost):** Acts as a residual corrector on top of the LSTM—trained to predict the LSTM's remaining error using the same physics features plus storm-severity sample weighting (up to 15× for high-Kp/deep-Dst hours).
5. **Conformal Prediction:** After ensemble training, a split-conformal calibration step is run on a held-out validation fold. Nonconformity scores are normalised by a real-time space-weather severity scale `s(Kp, Dst)`, so the prediction interval widens automatically during storm periods. Calibration used the validation portion of the 2020–2022 training window (roughly 20% of non-storm hours held out from training).
6. **Output:** The ensemble predicts TEC (in TECU), which is converted to estimated GNSS positioning error (in metres) via a standard obliquity mapping formula based on satellite elevation angle and augmentation mode (Single / Dual frequency / GAGAN-SBAS).

---

## 📊 Results

Test-set performance of the final ensemble (AttentionBiLSTM + XGBoost residual stack) on the held-out period (March 2023 – June 2024). The **baseline** shown here is a plain LSTM trained without attention or residual stacking (Stage 2 in the pipeline). No naive persistence baseline (TEC at *t* = TEC at *t − h*) has been computed yet.

> Units: MAE and RMSE in TECU (1 TECU ≈ 0.16 m single-frequency error at zenith).

| Station | Horizon | MAE — Ensemble | RMSE — Ensemble | MAE — Baseline | RMSE — Baseline |
|---|---|---|---|---|---|
| **Hyderabad** | 1 h | 4.67 | 7.07 | 5.32 | 6.94 |
| **Hyderabad** | 3 h | 8.11 | 11.04 | 9.90 | 12.87 |
| **Hyderabad** | 6 h | 9.26 | 13.23 | 12.93 | 16.99 |
| **Bangalore** | 1 h | 4.48 | 6.14 | 5.06 | 6.65 |
| **Bangalore** | 3 h | 6.72 | 8.92 | 8.64 | 11.41 |
| **Bangalore** | 6 h | 7.14 | 9.33 | 10.52 | 13.92 |
| **Lucknow** | 1 h | 6.16 | 9.01 | 7.43 | 10.37 |
| **Lucknow** | 3 h | 8.81 | 12.27 | 11.06 | 14.89 |
| **Lucknow** | 6 h | 11.06 | 15.79 | 14.50 | 20.01 |
| **Colombo** | 1 h | 4.75 | 6.39 | 5.27 | 6.88 |
| **Colombo** | 3 h | 6.91 | 9.19 | 9.29 | 11.93 |
| **Colombo** | 6 h | 7.81 | 10.64 | 11.46 | 15.13 |

Conformal prediction intervals were verified to hold **~93–96% empirical coverage** under calm conditions (Kp < 5) and **≥95.7% under storm conditions** (Kp ≥ 5) across all 12 models.

### Diagnostic Plots

Residuals (actual − predicted) over the full test window, showing behaviour around both the March 2023 G4 event (left cluster) and the May 2024 G5 event (right cluster):

**Bangalore — 1 h horizon**
![Bangalore 1h residuals](diagnostics/residuals_bangalore_1h.png)

**Hyderabad — 3 h horizon**
![Hyderabad 3h residuals](diagnostics/residuals_hyderabad_3h.png)

**Lucknow — 6 h horizon (hardest case)**
![Lucknow 6h residuals](diagnostics/residuals_lucknow_6h.png)

---

## 🗂 Data & Evaluation

### TEC Training Data

| Item | Detail |
|---|---|
| **Source** | NASA CDDIS archive — RINEX-format GNSS observation files, processed to derive Vertical TEC (VTEC) per station |
| **Solar/geomagnetic** | NOAA GOES X-ray flux, DSCOVR/ACE solar wind, Kyoto WDC Dst, NOAA Kp |
| **Years covered** | 2020-01-01 through 2024-12-31 (hourly resolution) |
| **Train split** | Chronological 80 / 20 block split. Blocks separated by gaps > 1 h are kept contiguous |
| **Validation** | ~20% of training-period hours, held out inside the training window, used for LSTM early stopping and conformal calibration |
| **Test set** | The final ~20% of chronological blocks, which includes the **March 2023 G4 storm window (2023-03-17 – 2023-04-30)**, held out from all training and calibration |
| **May 2024 G5 storm** | Falls in the natural test-period chronology (2024-05); also held out |

Both major storm events were **never seen during training or calibration**. They appear only in the test set, which is why the residual plots show large spikes at those dates.

---

## ⚠️ Limitations / Status

### What has been validated
- MAE and RMSE on the held-out test set (2023-03 to 2024-06) for all 4 stations × 3 horizons.
- Conformal prediction interval coverage, separately checked under calm (Kp < 5) and storm (Kp ≥ 5) conditions.
- Qualitative visual inspection of residuals around the March 2023 G4 and May 2024 G5 events.

### What has NOT been validated
- **GPS positioning error figures are estimated, not measured.** The metre-values on the dashboard are derived from the TEC forecast using a standard ionospheric mapping formula (`error ≈ 40.3 / f² × VTEC / sin(elevation)`). They have **not** been cross-checked against real GPS receiver logs or independently measured positioning errors.
- The models have not been tested on stations outside the four covered sites, or on solar-cycle conditions beyond 2020–2024.
- Live-feed inference accuracy: the pipeline was evaluated on archived data; real-time data latency and imputation artefacts have not been formally benchmarked.
- No comparison against a true climatological persistence baseline (i.e., "TEC at time *t* equals TEC at *t − h*"). The baseline in the Results table is a simpler LSTM, not a naive persistence model.

### What is planned
- Add a naive persistence baseline to the evaluation pipeline.
- Validate estimated GPS errors against actual receiver pseudorange residuals for at least one station.
- Extend coverage to additional Indian GNSS reference stations (IGS / CORS network).
- Explore solar-cycle generalisation by retraining with pre-2020 data.

---

## 📍 Monitored Stations

AEGIS provides localized forecasts for the following critical nodes in the Indian subcontinent:

| Station | Location | Lat | Lon | Strategic Importance |
|---|---|---|---|---|
| **Bangalore** | Karnataka, India | 12.97°N | 77.59°E | Near the magnetic equator; high ionospheric scintillation. |
| **Hyderabad** | Telangana, India | 17.37°N | 78.48°E | Key aviation and technological hub. |
| **Lucknow** | Uttar Pradesh, India | 26.85°N | 80.92°E | Northern boundary monitoring. |
| **Colombo** | Sri Lanka | 6.93°N | 79.84°E | Equatorial anomaly crest region. |

---

## 📡 Data Sources

AEGIS uses two categories of data: **training data** (historical, used to build and calibrate the models) and **live inputs** (streamed at runtime for inference).

### Training Data

| Parameter | Source | Years | Use Case |
|---|---|---|---|
| **Vertical TEC** | NASA CDDIS (RINEX obs. files) | 2020–2024 | Primary target variable for all 12 models |
| **Kp Index** | NOAA SWPC | 2020–2024 | Geomagnetic storm severity feature |
| **Solar Wind / IMF** | DSCOVR / ACE | 2020–2024 | IMF Bz, solar wind speed, density features |
| **X-ray Flux** | GOES-16 | 2020–2024 | Solar flare proxy feature |
| **Dst Index** | Kyoto WDC | 2020–2024 | Ring current / storm main-phase feature |

### Live Inputs (Runtime Inference)

| Parameter | Source | Update Frequency | Use Case |
|---|---|---|---|
| **Kp Index** | NOAA SWPC | 3-hour / 1-min estimates | Global geomagnetic storm intensity. |
| **Solar Wind (Speed/Density)** | DSCOVR / ACE | 1-minute | Velocity and pressure of plasma hitting Earth. |
| **IMF Bz** | DSCOVR / ACE | 1-minute | Southward magnetic field (triggers storms). |
| **X-ray Flux** | GOES-16/18 | 1-minute | Solar flare detection and radio blackouts. |
| **Dst Index** | Kyoto WDC | 1-hour | Ring current intensity (equatorial storms). |

---

## 💻 System Requirements

| Component | Minimum Specification | Recommended Specification |
|---|---|---|
| **OS** | Windows 10/11, macOS 12+, Ubuntu 20.04+ | Windows 11 / Ubuntu 22.04 |
| **Python** | 3.10 or newer | Python 3.11+ |
| **RAM** | 4 GB | 8 GB+ |
| **Disk Space** | ~500 MB (models + data) | 1 GB SSD |
| **Network** | Stable internet connection | Broadband (for reliable live ingestion) |

---

## 🚀 Installation & Setup

### 1. 🐍 Install Python
Download Python 3.10+ from [python.org](https://www.python.org/downloads/).
> **Windows users:** Ensure you check **"Add Python to PATH"** during installation.

### 2. 📥 Clone the Repository
```bash
git clone https://github.com/ParamPatil-03/AEGIS.git
cd AEGIS
```

### 3. 📦 Install Dependencies
Install the required libraries (PyTorch, XGBoost, FastAPI, Uvicorn, Pandas, etc.):
```bash
pip install -r requirements.txt
```

### 4. 🧠 Download Pre-trained Models
The trained model weights (~44 MB) are hosted on GitHub Releases. Run the automated script to fetch them:
```bash
python download_models.py
```

### 5. 🚀 Launch the System
**Windows:**
Simply double-click the `start_aegis.bat` file.

**Mac/Linux:**
```bash
python -m uvicorn api:app --host 127.0.0.1 --port 8000
```
The AEGIS models will load in the background, allowing the server to bind instantly. The web dashboard will automatically open at `http://localhost:8000`.

---

## 📊 Usage & Dashboard Guide

Once the dashboard is open, you will see several key modules:
- **Global Status HUD:** Displays the current Kp Index, Solar Wind Speed, and IMF Bz. This is your high-level overview of space weather conditions.
- **3D Interactive Globe:** Visualizes the position of the monitored stations and the Sun's current sub-solar point.
- **Forecast Charts:** Select a station and forecast horizon (1h, 3h, 6h) to view the AI predictions alongside historical data. The shaded regions represent the **Conformal Prediction uncertainty bands**.
- **GPS Error Gauges:** Shows the estimated error in meters for Single Frequency, Dual Frequency, and GAGAN-augmented GNSS receivers.
- **Event Replay:** Use the dropdown in the sidebar to switch from "Live Feed" to historical events like the "March 2023 G4 Storm" to see how the system performs under extreme conditions.

---

## 🔌 API Documentation

AEGIS exposes a fast JSON REST API that you can use to integrate forecasts into other applications (e.g., flight planning software, drone ground control stations).

### 🩺 `GET /health`
Returns the status of the server and model loader.
```json
{
  "status": "ready",
  "loaded_models": 24,
  "device": "cpu"
}
```

### 📈 `GET /api/forecast/all`
Returns the latest forecasts for all stations and all horizons.
**Query Params:**
- `event` (default: "live"): "live", "march_2023_g4", etc.
- `elevation_deg` (default: 45.0): Satellite elevation angle.
- `mode` (default: "single_frequency"): GNSS mode.

### ⏪ `GET /api/replay`
Fetches a full time-series replay for a specific historical storm.
**Query Params:** `event`, `station`, `horizon`, `elevation_deg`, `mode`.

---

## 📁 Project Structure

```text
AEGIS/
├── api.py                  # FastAPI core server & background ingestion
├── live_ingest.py          # Real-time NOAA SWPC data ingestion worker
├── data_acquisition.py     # Historical dataset fetcher (Earthdata API)
├── stage1_split.py         # Data preprocessing pipeline
├── stage4_lstm_v2.py       # AttentionBiLSTM training module
├── stage5_ensemble.py      # XGBoost ensemble training module
├── stage6_diagnostics.py   # Model evaluation & metrics generation
├── tec_to_gps_error.py     # Physics engine: TEC to GNSS error in meters
├── download_models.py      # Fetches .pt and .json models from GitHub Releases
├── index.html              # Frontend web application (HTML/CSS/JS)
├── start_aegis.bat         # Windows quick-start script
├── requirements.txt        # Python dependency manifest
├── models/                 # Directory for downloaded pre-trained models
├── data/                   # Live buffers and GeoJSON assets
├── diagnostics/            # Generated performance plots (PNGs)
└── fonts/                  # UI Typography assets
```

---

## 🛠️ Troubleshooting

- **"Python is not recognized as an internal or external command"**
  Reinstall Python and ensure "Add Python to PATH" is checked.
- **"ModuleNotFoundError: No module named 'uvicorn'"**
  Ensure you ran `pip install -r requirements.txt` in the correct directory/environment.
- **"FileNotFoundError: [Errno 2] No such file or directory: 'models/...'"**
  You forgot to run `python download_models.py`.
- **Port 8000 already in use**
  Run `start_aegis.bat` again (it auto-kills blocking processes), or start the server on a different port: `python -m uvicorn api:app --port 8001`.

---

## ⚠️ License & Copyright

**Copyright © 2024 Param Patil. All rights reserved.**

This project, including its source code, trained model weights, and associated assets, is the intellectual property of the author.
- **Personal/Educational Use:** Allowed with proper attribution.
- **Commercial Use & Redistribution:** Strictly prohibited without explicit written permission.
- **Model Weights:** Provided solely for running this project locally and may not be used to build derivative products.

---

## ✉️ Contact

For research inquiries, commercial licensing, or general questions, please reach out:

- **Author:** Param Patil
- **Email:** parampatil658@gmail.com
- **GitHub:** [ParamPatil-03](https://github.com/ParamPatil-03)

---
<div align="center">
  <i>"Predicting the invisible weather of near-Earth space."</i>
</div>
