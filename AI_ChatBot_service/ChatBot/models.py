import uuid
from django.db import models


class ChatSession(models.Model):
    PROVIDER_GROQ = 'groq'
    PROVIDER_CLAUDE = 'claude'

    PROVIDER_CHOICES = [
        (PROVIDER_GROQ, 'Groq'),
        (PROVIDER_CLAUDE, 'Claude'),
    ]

    session_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    student_id = models.UUIDField()
    title = models.CharField(max_length=255, blank=True, null=True)
    # Which LLM answers this session. Set once to claude on the first attachment
    # upload and never changed back. Not exposed through the API.
    llm_provider = models.CharField(
        max_length=20, choices=PROVIDER_CHOICES, default=PROVIDER_GROQ
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'chat_session'
        ordering = ['-created_at']

    def __str__(self):
        return f"Session {self.session_id} - Student {self.student_id}"


class ChatMessage(models.Model):
    ROLE_CHOICES = [
        ('user', 'User'),
        ('assistant', 'Assistant'),
    ]

    message_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(
        ChatSession,
        on_delete=models.CASCADE,
        related_name='messages'
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES)
    content = models.TextField()
    # The sources of a Claude answer, as returned when it was sent (lecture names
    # are a snapshot). Null for user messages, Groq answers and older answers.
    sources = models.JSONField(null=True, blank=True, default=None)

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'chat_message'
        ordering = ['created_at']

    def __str__(self):
        return f"{self.role} message in session {self.session.session_id}"


class ChatAttachment(models.Model):
    STATUS_PENDING = 'pending'
    STATUS_PROCESSING = 'processing'
    STATUS_READY = 'ready'
    STATUS_FAILED = 'failed'
    STATUS_DELETED = 'deleted'

    STATUS_CHOICES = [
        (STATUS_PENDING, 'Pending'),
        (STATUS_PROCESSING, 'Processing'),
        (STATUS_READY, 'Ready'),
        (STATUS_FAILED, 'Failed'),
        (STATUS_DELETED, 'Deleted'),
    ]

    DETECTED_TYPE_CHOICES = [
        ('application/pdf', 'PDF'),
        ('image/png', 'PNG'),
        ('image/jpeg', 'JPEG'),
    ]

    attachment_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(
        ChatSession,
        on_delete=models.CASCADE,
        related_name='attachments'
    )
    student_id = models.UUIDField()
    original_name = models.CharField(max_length=255)
    detected_type = models.CharField(max_length=50, choices=DETECTED_TYPE_CHOICES)
    size_bytes = models.PositiveBigIntegerField()
    # Relative to the attachment store root; never exposed through the API.
    storage_path = models.CharField(max_length=255, unique=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    processing_step = models.CharField(max_length=50, null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    # Filled by a later processing step; never exposed through the API.
    provider_file_id = models.CharField(max_length=255, null=True, blank=True)
    # Pages counted toward the session page limit (an image counts as one).
    # Set by the processing worker; never exposed through the API.
    page_count = models.PositiveIntegerField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'chat_attachment'
        ordering = ['created_at']
        indexes = [
            models.Index(fields=['session', 'status'], name='chat_att_session_status_idx'),
        ]

    def __str__(self):
        return f"Attachment {self.attachment_id} in session {self.session_id}"


class ChatTokenUsage(models.Model):
    """Claude usage of one student on one quota day, in price-weighted units
    (see ChatBot/services/token_quota.py). Incremented atomically."""

    student_id = models.UUIDField()
    # The date in CLAUDE_QUOTA_TIME_ZONE on which the messages started.
    day = models.DateField()
    units = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = 'chat_token_usage'
        constraints = [
            models.UniqueConstraint(fields=['student_id', 'day'], name='chat_usage_student_day_uniq'),
        ]

    def __str__(self):
        return f"Usage of student {self.student_id} on {self.day}: {self.units}"
