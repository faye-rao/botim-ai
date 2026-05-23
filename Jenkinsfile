pipeline {
    agent any

    environment {
        DOCKER_COMPOSE = 'docker compose'
    }

    stages {
        stage('Prepare Environment') {
            steps {
                withCredentials([
                        file(credentialsId: 'botim-ai-env', variable: 'ENV_FILE'),
                        file(credentialsId: 'botim-ai-voice-env', variable: 'VOICE_ENV_FILE'),
                        file(credentialsId: 'botim-ai-livekit-env', variable: 'LIVEKIT_ENV_FILE'),
                        file(credentialsId: 'botim-ai-web-env', variable: 'WEB_ENV_FILE')
                    ]) {
                        sh "cp \$ENV_FILE ./api/.env"
                        sh "cp \$VOICE_ENV_FILE ./voice/.env"
                        sh "cat \$LIVEKIT_ENV_FILE >> ./api/.env"
                        sh "cp \$WEB_ENV_FILE ./web/.env"
                    }
            }
        }

        stage('Build Images') {
            steps {
                script {
                    echo "Building Docker images using docker compose..."
                    sh "${DOCKER_COMPOSE} build"
                }
            }
        }

        stage('Deploy Services') {
            steps {
                script {
                    echo "Deploying services using docker compose..."
                    sh "${DOCKER_COMPOSE} up -d"
                }
            }
        }
    }

    post {
        always {
            // Güvenlik: .env dosyasını temizle
            sh "rm -f ./api/.env ./voice/.env ./web/.env"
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
