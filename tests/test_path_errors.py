"""Unified PATH_OUT_OF_ROOTS normalization across toolkits."""

from __future__ import annotations

from coworker.roots import (
    PATH_OUT_OF_ROOTS,
    normalize_path_error,
    path_out_of_roots_error,
)


def test_path_out_of_roots_error_has_recovery_hint():
    err = path_out_of_roots_error()
    assert err["error"] == PATH_OUT_OF_ROOTS
    assert err["recovery"] == "request_directory"
    assert "request_directory" in err["hint"]


def test_normalize_aisuite_wording():
    raw = {"error": "Path escapes allowed roots: I:\\2046\\handbook"}
    out = normalize_path_error(raw)
    assert out is not None
    assert out["error"] == PATH_OUT_OF_ROOTS
    assert out["recovery"] == "request_directory"
    assert "handbook" in out["detail"]


def test_normalize_exception_message():
    out = normalize_path_error(PermissionError("Path escapes allowed roots: /tmp/x"))
    assert out is not None
    assert out["error"] == PATH_OUT_OF_ROOTS


def test_normalize_leaves_unrelated_errors():
    assert normalize_path_error({"error": "file not found"}) is None
    assert normalize_path_error(ValueError("boom")) is None
