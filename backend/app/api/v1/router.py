from fastapi import APIRouter

from app.api.v1.endpoints import ai, analyze, clean, files, health

api_router = APIRouter()
api_router.include_router(health.router, tags=["Health"])
api_router.include_router(analyze.router, tags=["Data Quality"])
api_router.include_router(clean.router, tags=["Cleaning"])
api_router.include_router(ai.router, tags=["AI Assistant"])
api_router.include_router(files.router, tags=["Files"])
