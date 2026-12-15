FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
RUN python -m pip install --no-cache-dir fastapi==0.165.2 uvicorn==0.55.0 segno==1.6.6 "jsonschema[format-nongpl]==4.26.0" ruamel.yaml==0.19.1 referencing==0.37.0
COPY contracts/*.schema.json contracts/
COPY docs/contract-drafts/*.schema.json docs/contract-drafts/
COPY data/kb/*.yaml data/kb/
COPY services/vision/app/routers/designs.py services/vision/app/routers/kb.py services/vision/app/routers/
COPY deploy/preview.py deploy/
RUN mkdir -p var && chown 65534:65534 var
USER 65534:65534
CMD ["python", "-m", "uvicorn", "deploy.preview:app", "--host", "0.0.0.0", "--port", "8000"]
