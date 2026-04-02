FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app
ENV POSTGRES_URI=postgresql://postgres:Huawei1234!.@host.docker.internal:15432/botim_ai
ENV DATABASE_HOST=host.docker.internal:15432
ENV LANGFUSE_HOST=http://host.docker.internal:3000
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./api/
EXPOSE 5000
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "4", "-k", "uvicorn.workers.UvicornWorker", "api.app:app"]
