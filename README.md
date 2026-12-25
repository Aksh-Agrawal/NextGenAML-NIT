# NextGenAML – Next-Generation AML Fund Flow Tracking System

### X-Bank of India – Problem Statement 3

> **End-to-end machine learning pipeline** for detecting money laundering via
> graph-based analysis of financial transaction networks.

---

## Architecture

```
NextGenAML/
├── ingestion/          # CSV → Memgraph property graph ingestion
│   ├── ingest_amlsim.py     Bulk-load AMLSim CSVs into Memgraph
│   └── graph_query.py       Cypher helpers (circular, dormant, structuring)
├── models/             # PyTorch Geometric GNN Models
│   ├── line_mvgnn.py        ★ LineMVGNN – Line Graph + bidirectional MP
│   ├── graphsage_inductive.py  Inductive embedding for dormant accounts
│   └── edge_encoder.py      AML-specific pattern-aware edge encoder
├── training/
│   └── train.py             NeighborLoader + FP16 AMP + GradScaler
├── api/                # FastAPI Microservice Backend
│   ├── main.py              All REST endpoints
│   ├── schemas.py           Pydantic models
│   ├── inference_engine.py  AMLInferenceEngine wrapper
│   ├── monitor.py           RealTimeAMLMonitor
│   └── metrics.py           Prometheus metrics
└── dashboard/
    └── app.py               Streamlit frontend (Pyvis + LangChain + Gemini)
```

## Quick Start

### 1. Prerequisites

- Docker Desktop (running)
- Python 3.11+ with venv (or use the existing `aml_system/venv`)
- NVIDIA GPU with CUDA 11.8+ (RTX 4050 or better)

### 2. Environment Setup

```bash
# Copy env template and fill in your Google API key
copy .env.example .env
# Edit .env -> set GOOGLE_API_KEY=...
```

### 3. Install Dependencies

```bash
pip install -r requirements.txt
# PyTorch with CUDA (separate command):
pip install torch==2.1.0 --index-url https://download.pytorch.org/whl/cu118
pip install torch_geometric
```

### 4. Start Everything (Windows)

```bash
start.bat
```

**Or manually:**

```bash
# Terminal 1: Memgraph
docker-compose up -d memgraph

# Terminal 2: FastAPI backend for local development
python -m uvicorn api.main:app --host 127.0.0.1 --port 8089 --reload

# Terminal 3: Streamlit dashboard
streamlit run dashboard/app.py
```

### 5. Ingest Data

```bash
# Copy AMLSim CSV files into the data/ folder, then:
python ingestion/ingest_amlsim.py --csv_path data/HI-Small_Trans.csv

# All CSVs:
python ingestion/ingest_amlsim.py --csv_path data/ --all_csvs
```

### 6. Train the Model

```bash
# LineMVGNN (recommended – our custom model):
python training/train.py --model line_mvgnn --epochs 50

# GraphSAGE (inductive, faster):
python training/train.py --model graphsage --epochs 50
```

### 7. Open Dashboard

- **Streamlit:** http://localhost:8501
- **API Swagger:** http://localhost:8089/docs
- **Memgraph Lab:** http://localhost:3000

---

## Deploy on Render

This repo deploys cleanly as two Render services:

1. **Backend**: a Python web service from the repo root.
2. **Frontend**: a static site from `nextgen-frontend`.

Use the root [render.yaml](render.yaml) as the starting point. The important runtime settings are:

- Backend build command: `pip install -r requirements.txt`
- Backend start command: `uvicorn api.main:app --host 0.0.0.0 --port $PORT`
- Frontend build command: `npm ci && npm run build`
- Frontend publish directory: `nextgen-frontend/out`
- Frontend API URL: set `NEXT_PUBLIC_API_URL` to your backend Render URL
- Backend CORS: set `FRONTEND_ORIGINS` to your frontend Render URL

Notes:

- The backend can run without a local frontend build; it now returns a JSON status response at `/` when `nextgen-frontend/out` is absent.
- Render will not run the local `docker-compose.yml`, so Memgraph must be hosted separately or replaced with another reachable graph backend for production use.

---

## Core Technology

| Component          | Technology                                   |
| ------------------ | -------------------------------------------- |
| Graph DB           | **Memgraph** (in-memory Cypher) + GQLAlchemy |
| ML Core            | **PyTorch Geometric** – custom LineMVGNN     |
| Inductive Learning | **GraphSAGE** (SAGEConv, 3 layers)           |
| Backend            | **FastAPI** + uvicorn (async microservice)   |
| Frontend           | **Streamlit** + **Pyvis** (physics graph)    |
| GenAI              | **LangChain** + **Google Gemini 2.0 Flash**  |
| GPU Optimization   | FP16 AMP, NeighborLoader [20,10], GradScaler |

## AML Typologies Detected

| Typology                    | Detection Method                                 |
| --------------------------- | ------------------------------------------------ |
| **Rapid Layering**          | LineMVGNN attention weights > 0.7                |
| **Circular Round-Tripping** | Cypher `MATCH p=(a)-[:TRANSACTION*3..6]->(a)`    |
| **Structuring / Smurfing**  | Amount cluster near $10,000 threshold            |
| **Dormant Activation**      | Inactive 180+ days → high-value transfer         |
| **KYC Mismatch**            | Node risk score vs. transaction volume deviation |

## Hardware Constraints (RTX 4050, 8 GB VRAM)

- `NeighborLoader`: max **20 hop-1 neighbors**, **10 hop-2 neighbors**
- `torch.cuda.amp.autocast()`: FP16 forward pass on Tensor Cores
- `GradScaler`: FP16-safe backpropagation
- `num_workers=4`, `pin_memory=True`: PCIe DMA transfers

---

> Built for X-Bank of India Hackathon – Problem Statement 3

## Voice matching for payments

Every payment from the UPI phone needs the payer's enrolled voice. Preset and stream traffic is only held when it is risky.

1. `pip install -r requirements.txt`
2. `python scripts/setup_voice_match.py` downloads the CAM++ model (about 30 MB) and prints the lines to add to `.env`.
3. Restart the API, open the simulator, choose an account and record its voice. The operator token is `API_SECRET_TOKEN`.

| Setting | Default | Meaning |
|---|---|---|
| `VOICE_MATCH_ALL_PAYMENTS` | `true` | `false` asks for a voice only on risky payments |
| `VOICE_MATCH_THRESHOLD` | `0.6` | Similarity needed. This is a starting value; tune it with your own users |
| `VOICE_MATCH_MAX_ATTEMPTS` | `3` | Mismatches before the payment is stopped |

This is a prototype control. It has no cloned-voice detection and no second factor, so do not use it for real money.
