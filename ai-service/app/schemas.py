"""Pydantic response schemas for the Attainly AI service."""

from __future__ import annotations

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    model_loaded: bool
    model_dir_exists: bool
    busy: bool


class ReadyResponse(BaseModel):
    ready: bool
    model_dir_exists: bool
    auth_configured: bool


class PageText(BaseModel):
    page_number: int
    text: str
    truncated: bool


class ExtractResponse(BaseModel):
    model: str
    text: str
    pages: list[PageText]
    duration_ms: int
    truncated: bool
    device: str
