FROM python:3.11-slim
WORKDIR /app
COPY services/api/requirements.txt services/api/requirements.txt
RUN pip install --no-cache-dir -r services/api/requirements.txt
COPY services/api services/api
COPY fixtures fixtures
WORKDIR /app/services/api
RUN useradd -m app && mkdir -p /app/var && chown -R app /app/var
USER app
CMD ["sh", "-c", "python manage.py migrate && python manage.py seed && uvicorn app.main:app --host 0.0.0.0 --port 8103"]
