from rest_framework import serializers

from .models import FailedOTP

class SendOTPSerializer(serializers.Serializer):
    email = serializers.EmailField()
    otp = serializers.CharField(max_length=10)
    username = serializers.CharField(required=False, allow_blank=True)

    purpose = serializers.ChoiceField(
    choices=FailedOTP.Purpose.choices,
    default=FailedOTP.Purpose.REGISTRATION,
)


class FailedOTPSerializer(serializers.ModelSerializer):
    class Meta:
        model = FailedOTP
        fields = [
            "id",
            "email",
            "purpose",
            "retry_count",
            "failure_reason",
            "failed_at",
        ]
        read_only_fields = fields