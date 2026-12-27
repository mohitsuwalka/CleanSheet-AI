"""Tests for production configuration, CORS hardening, and security response headers."""

import unittest

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


class TestProductionConfigurationAndHeaders(unittest.TestCase):
    def test_debug_defaults_to_false(self) -> None:
        settings = Settings(_env_file=None)
        self.assertFalse(settings.debug)
        self.assertFalse(settings.is_production)

    def test_development_enables_docs_and_sets_security_headers_without_hsts(self) -> None:
        dev_app = create_app(Settings(app_env="development", debug=False))
        client = TestClient(dev_app)

        docs_res = client.get("/docs")
        self.assertEqual(docs_res.status_code, 200)

        redoc_res = client.get("/redoc")
        self.assertEqual(redoc_res.status_code, 200)

        health_res = client.get("/api/v1/health")
        self.assertEqual(health_res.status_code, 200)
        self.assertEqual(health_res.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(
            health_res.headers.get("referrer-policy"),
            "strict-origin-when-cross-origin",
        )
        self.assertIn("camera=()", health_res.headers.get("permissions-policy", ""))
        # Must NOT block Excel task-pane embedding
        self.assertIsNone(health_res.headers.get("x-frame-options"))
        # No HSTS in development HTTP
        self.assertIsNone(health_res.headers.get("strict-transport-security"))

    def test_production_disables_docs_and_redoc_and_sets_hsts_on_https(self) -> None:
        prod_settings = Settings(
            app_env="production",
            debug=True,  # must still be forced False in production
            cors_origins="https://addin.example.com",
            trust_proxy_headers=True,
        )
        prod_app = create_app(prod_settings)
        self.assertFalse(prod_app.debug)

        client = TestClient(prod_app)
        self.assertEqual(client.get("/docs").status_code, 404)
        self.assertEqual(client.get("/redoc").status_code, 404)
        self.assertEqual(client.get("/openapi.json").status_code, 404)

        root_res = client.get("/")
        self.assertEqual(root_res.status_code, 200)
        self.assertNotIn("docs", root_res.json())

        # Plain HTTP request in production does not set HSTS
        http_res = client.get("/api/v1/health")
        self.assertIsNone(http_res.headers.get("strict-transport-security"))

        # HTTPS request (via trusted proxy header) sets HSTS
        https_res = client.get(
            "/api/v1/health",
            headers={"X-Forwarded-Proto": "https"},
        )
        self.assertEqual(
            https_res.headers.get("strict-transport-security"),
            "max-age=31536000; includeSubDomains",
        )
        self.assertIsNone(https_res.headers.get("x-frame-options"))

    def test_production_rejects_wildcard_cors_origins(self) -> None:
        bad_settings = Settings(app_env="production", cors_origins="*")
        with self.assertRaises(ValueError):
            create_app(bad_settings)

    def test_cors_restricts_methods_and_allows_required_byok_headers(self) -> None:
        prod_app = create_app(
            Settings(
                app_env="production",
                cors_origins="https://addin.example.com",
            )
        )
        client = TestClient(prod_app)

        # Allowed method + required BYOK headers
        ok_preflight = client.options(
            "/api/v1/ai/plan",
            headers={
                "Origin": "https://addin.example.com",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type,X-AI-Provider,X-AI-Model,X-AI-API-Key",
            },
        )
        self.assertEqual(ok_preflight.status_code, 200)
        allowed_methods = ok_preflight.headers.get("access-control-allow-methods", "")
        self.assertIn("POST", allowed_methods)
        self.assertNotIn("DELETE", allowed_methods)
        self.assertNotIn("PUT", allowed_methods)

        # Disallowed method rejected
        bad_preflight = client.options(
            "/api/v1/ai/plan",
            headers={
                "Origin": "https://addin.example.com",
                "Access-Control-Request-Method": "DELETE",
            },
        )
        self.assertEqual(bad_preflight.status_code, 400)


if __name__ == "__main__":
    unittest.main()
