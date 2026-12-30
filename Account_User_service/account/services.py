import secrets
import requests
from django.conf import settings
from .rabbitmq_publisher import publish_otp  #AR

def generate_otp():
    return str(secrets.randbelow(900000) + 100000)


def send_otp(email, otp, username, purpose="REGISTRATION"):
    try:
        publish_otp(email, otp, purpose=purpose)

        print("OTP sent via RabbitMQ")

        return {"message": "OTP sent via RabbitMQ"}

    except Exception:
        print("RabbitMQ failed, fallback to HTTP")

    payload = {
        "email": email,
        "otp": otp,
        "username": username,
        "purpose": purpose,
    }

    try:
        response = requests.post(
            settings.NOTIFICATION_SERVICE_URL,
            json=payload,
            timeout=30,
        )

        response.raise_for_status()
        return response.json()

    except Exception:
        print("HTTP OTP delivery failed")
        return {"error": "Failed to send OTP"}