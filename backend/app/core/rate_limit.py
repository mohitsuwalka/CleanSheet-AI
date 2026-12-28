"""Lightweight in-memory sliding-window rate limiter.

Limitations:
- Intended for a SINGLE backend instance only.
- Counters live in process memory and reset when the server restarts.
- For multi-instance / distributed deployments, replace with Redis or
  an API gateway / reverse-proxy rate limiter.

Security guarantees:
- Never logs API keys, authorization headers, worksheet contents, or bodies.
- Ignores `X-Forwarded-For` unless `TRUST_PROXY_HEADERS=true` is explicitly set.
"""

from __future__ import annotations

import math
import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import Depends, Request

from app.core.config import Settings, get_settings
from app.core.exceptions import CleanSheetError

MAX_TRACKED_BUCKETS = 10_000


class InMemoryRateLimiter:
    """Sliding-window rate limiter keyed by (bucket_name, client_ip)."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(
        self,
        bucket: str,
        client_ip: str,
        limit: int,
        window_seconds: int,
    ) -> tuple[bool, int]:
        """Record a hit and return (allowed, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        key = (bucket, client_ip)

        with self._lock:
            # Opportunistic cleanup to keep memory bounded if many unique IPs hit the server.
            if len(self._hits) > MAX_TRACKED_BUCKETS:
                stale_keys = [
                    k for k, dq in self._hits.items() if not dq or dq[-1] <= cutoff
                ]
                for stale_key in stale_keys:
                    self._hits.pop(stale_key, None)

            dq = self._hits[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= limit:
                retry_after = max(1, math.ceil(window_seconds - (now - dq[0])))
                return False, retry_after

            dq.append(now)
            return True, 0

    def reset(self) -> None:
        """Clear all tracked counters (useful for deterministic automated tests)."""
        with self._lock:
            self._hits.clear()


rate_limiter = InMemoryRateLimiter()


def resolve_client_ip(request: Request, trust_proxy_headers: bool) -> str:
    """Resolve client IP without trusting spoofable headers by default."""
    if trust_proxy_headers:
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            first_ip = forwarded_for.split(",")[0].strip()
            if first_ip:
                return first_ip

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _enforce_limit(
    request: Request,
    bucket: str,
    limit: int,
    window_seconds: int,
    trust_proxy_headers: bool,
) -> None:
    if limit <= 0 or window_seconds <= 0:
        return
    client_ip = resolve_client_ip(request, trust_proxy_headers)
    allowed, retry_after = rate_limiter.check(bucket, client_ip, limit, window_seconds)
    if not allowed:
        raise CleanSheetError(
            code="RATE_LIMIT_EXCEEDED",
            message=(
                f"Rate limit exceeded ({limit} requests per {window_seconds}s). "
                "Please wait before trying again."
            ),
            status_code=429,
            headers={"Retry-After": str(retry_after)},
        )


def rate_limit_ai_test(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    _enforce_limit(
        request=request,
        bucket="ai_test",
        limit=settings.ai_test_rate_limit_per_minute,
        window_seconds=settings.rate_limit_window_seconds,
        trust_proxy_headers=settings.trust_proxy_headers,
    )


def rate_limit_ai_plan(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    _enforce_limit(
        request=request,
        bucket="ai_plan",
        limit=settings.ai_plan_rate_limit_per_minute,
        window_seconds=settings.rate_limit_window_seconds,
        trust_proxy_headers=settings.trust_proxy_headers,
    )


def rate_limit_file_parse(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    _enforce_limit(
        request=request,
        bucket="file_parse",
        limit=settings.file_parse_rate_limit_per_minute,
        window_seconds=settings.rate_limit_window_seconds,
        trust_proxy_headers=settings.trust_proxy_headers,
    )


def rate_limit_file_export(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    _enforce_limit(
        request=request,
        bucket="file_export",
        limit=settings.file_export_rate_limit_per_minute,
        window_seconds=settings.rate_limit_window_seconds,
        trust_proxy_headers=settings.trust_proxy_headers,
    )
