FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

COPY . .
RUN pip install --no-cache-dir .

RUN python voice_agent_eleven_labs.py download-files

CMD ["python", "voice_agent_eleven_labs.py", "dev"]
