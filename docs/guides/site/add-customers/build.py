#!/usr/bin/env python3
"""Rebuild the stable adding-customers PDF with the shared guide builder."""
from pathlib import Path
import subprocess
import sys

site = Path(__file__).resolve().parents[1]
subprocess.run([sys.executable, str(site / "make-pdf.py"), str(site / "md/add-customers.md")], check=True)
