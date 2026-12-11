from rest_framework import serializers
from .models import ChatSession, ChatMessage, ChatAttachment


class ChatSessionSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatSession
        fields = [
            'session_id',
            'student_id',
            'title',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['session_id', 'created_at', 'updated_at']


class ChatMessageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatMessage
        fields = [
            'message_id',
            'session',
            'role',
            'content',
            'created_at',
            'sources',
        ]
        read_only_fields = ['message_id', 'created_at', 'sources']

    # "sources" only when saved (Claude answers): user messages, Groq answers and
    # older answers keep exactly the fields they had before.
    def to_representation(self, instance):
        data = super().to_representation(instance)
        if data.get('sources') is None:
            data.pop('sources', None)
        return data


class CreateChatSessionSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatSession
        fields = ['title']


class SendMessageSerializer(serializers.Serializer):
    content = serializers.CharField()


class ChatAttachmentSerializer(serializers.ModelSerializer):
    # storage_path, provider_file_id and student_id are intentionally excluded.
    session_id = serializers.UUIDField(read_only=True)

    class Meta:
        model = ChatAttachment
        fields = [
            'attachment_id',
            'session_id',
            'original_name',
            'detected_type',
            'size_bytes',
            'status',
            'processing_step',
            'attempts',
            'created_at',
            'updated_at',
        ]
        read_only_fields = fields
