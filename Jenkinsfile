pipeline {
    agent any

    environment {
        DOCKER_COMPOSE = 'docker-compose'
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Build Images') {
            steps {
                script {
                    echo "Building Docker images using docker-compose..."
                    sh "${DOCKER_COMPOSE} build"
                }
            }
        }

        stage('Deploy Services') {
            steps {
                script {
                    echo "Deploying services using docker-compose..."
                    sh "${DOCKER_COMPOSE} up -d"
                }
            }
        }
    }

    post {
        always {
            echo 'Deployment Pipeline Completed.'
        }
        success {
            echo 'Deployment SUCCEEDED.'
        }
        failure {
            echo 'Deployment FAILED. Please check logs.'
        }
    }
}
