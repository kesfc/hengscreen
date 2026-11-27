"""Extract the final 21 sessions of Li Xuebo's CC BY 4.0 price archive.
Usage: python scripts/collect-ashare.py /path/to/china_ashare_daily_prices_2005_2026.h5
Dependencies: h5py, numpy. The source HDF5 file is verified before use.
"""
import datetime
import hashlib
import json
import math
from pathlib import Path
import re
import sys
from urllib.request import urlopen

import h5py
import numpy as np

SOURCE_HASH = "606a5f5ac1ec00542778fec1254f9e59d6666e24b9f0321eadf10556c8f41198"
NAMES = "https://www.cninfo.com.cn/new/data/szse_stock.json"
source = Path(sys.argv[1])
digest = hashlib.sha256()
with source.open("rb") as stream:
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
if digest.hexdigest() != SOURCE_HASH:
    raise ValueError("Unexpected archive checksum")
with urlopen(NAMES, timeout=25) as response:
    register = json.load(response)["stockList"]
categories = {r['code']:r['category'] for r in register if r['category'] in ('A股','CDR')}
names = {r["code"]: r["zwjc"] for r in register if r["category"] == "A股"}

def number(value):
    return float(value) if math.isfinite(value) and value > 0 else None

with h5py.File(source, "r") as h:
    dates = (np.datetime64("2000-01-01") + h["date"][-21:].astype("timedelta64[D]")).astype(str).tolist()
    codes = h["stock_code"].asstr()[:]
    closes = h["close"][-21:, :]
    previous = h["previous_close"][-1, :]
    assert len(codes) == 5385 and dates[-1] == "2026-08-14"
rows = []
for i, key in enumerate(codes):
    m = re.fullmatch(r"(SH|SZ|BJ)[.]?(\d{6})", key, re.I)
    if not m:
        raise ValueError("Unexpected source identifier: " + key)
    exchange, code = m[1].upper(), m[2]
    if code == '689009':  # The source universe includes Ninebot, a CDR (not an A share).
        if categories.get(code) != 'CDR':
            raise ValueError('Issuer classification changed, check the register')
        continue
    rows.append({"code": code, "exchange": exchange, "sourceCode": key, "name": names.get(code),
                 "closes": [number(p) for p in closes[:, i]], "previousClose": number(previous[i])})
assert len(set(r["code"] for r in rows)) == len(rows) == 5384
payload = {"schema": 1, "archiveCount": 5385, "excludedCDR": ["sh689009"], "asOf": dates[-1], "dates": dates, "doi": "10.5281/zenodo.22234132",
           "namesRetrieved": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
           "sha256": SOURCE_HASH, "rows": rows}
destination = Path(__file__).resolve().parents[1] / "dist/data/ashare.json"
destination.write_text(json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf8")
print("Written",len(rows),"source identifiers;",sum(r["name"] is not None for r in rows),"names;",
      sum(r["closes"][-1] is not None for r in rows),"valid final closes")
