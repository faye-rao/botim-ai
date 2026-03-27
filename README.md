# botim-ai

This repository contains the `botim-ai` project with a React frontend (Vite) and a Python backend (Flask). 

## Project Structure

```text
botim-ai/
├── api/                    # Backend API (Python/Flask)
│   ├── app.py              # Flask app entrypoint
│   ├── requirements.txt    # Python dependencies
│   └── Dockerfile          # Production Dockerfile for API running gunicorn
├── web/                    # Frontend (React/Vite)
│   ├── src/                # Source code
│   ├── package.json        # Node dependencies
│   ├── nginx.conf          # Nginx configuration for serving the built frontend
│   └── Dockerfile          # Multi-stage Dockerfile (Node build -> Nginx serve)
├── docker-compose.yml      # Orchestrates the API and Web containers
└── Jenkinsfile             # CI/CD pipeline for automated builds and deployments
```

## Running the Application Locally

You can run the entire application stack locally using Docker Compose:

1. Ensure you have Docker and Docker Compose installed.
2. Build and start the containers in detached mode:
   ```bash
   docker-compose up -d --build
   ```
3. Access the services:
   - **Frontend (Web)**: http://localhost:80
   - **Backend (API)**: http://localhost:5000

## CI/CD Deployment
This project uses Jenkins for automated deployments. The `Jenkinsfile` contains the pipeline configuration that automatically builds the images and deploys them via Docker Compose.
