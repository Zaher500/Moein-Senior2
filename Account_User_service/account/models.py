from django.db import models
import uuid
from django.contrib.auth.hashers import make_password, check_password

class User(models.Model):
    class Role(models.TextChoices):
        STUDENT = 'STUDENT', 'Student'
        ADMIN = 'ADMIN', 'Admin'
        MAIN_ADMIN = 'MAIN_ADMIN', 'Main Admin'

    user_id = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False
    )
    username = models.CharField(max_length=150, unique=True)
    email = models.EmailField(unique=True)
    google_sub = models.CharField(max_length=255, unique=True, null=True, blank=True)
    phone = models.CharField(max_length=10, blank=True, null=True)
    password = models.CharField(max_length=128)  

    role = models.CharField(
        max_length=20,
        choices=Role.choices,
        default=Role.STUDENT
    )

    is_active = models.BooleanField(default=True)

    must_change_password = models.BooleanField(
        default=False
    )

    token_version = models.PositiveIntegerField(          #For when you change the temporary password
    default=1                                               #Because we already have existing users, and we want to add the field without having to manually provide a value for each user.
    )
    
    admin_permissions = models.ManyToManyField(
        'AdminPermission',
        blank=True,                          #Admin account can start without any permissions, until the Main Admin assigns the appropriate permissions
        related_name='users'
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    def set_password(self, raw_password):
        """Hash the password before saving"""
        self.password = make_password(raw_password)
    
    def check_password(self, raw_password):
        """Check if the raw password matches the hashed one"""
        return check_password(raw_password, self.password)
    
    def __str__(self):
        return self.username
    
    class Meta:
        db_table = 'Account'


class Student(models.Model):

    student_id = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False
    )
    user_id = models.OneToOneField(
        User, 
        on_delete=models.CASCADE,
        related_name='student_profile'
    )
    
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    def __str__(self):
        return f"Student: {self.user_id.username}"
    
    class Meta:
        db_table = 'Student'

class AdminPermission(models.Model):

    class Code(models.TextChoices):
        VIEW_STUDENTS = 'VIEW_STUDENTS', 'View Students'
        EDIT_STUDENTS = 'EDIT_STUDENTS', 'Edit Students'
        DELETE_STUDENTS = 'DELETE_STUDENTS', 'Delete Students'

        VIEW_COURSES = 'VIEW_COURSES', 'View Courses'
        CREATE_COURSES = 'CREATE_COURSES', 'Create Courses'
        EDIT_COURSES = 'EDIT_COURSES', 'Edit Courses'
        DELETE_COURSES = 'DELETE_COURSES', 'Delete Courses'

    code = models.CharField(
        max_length=30,
        choices=Code.choices,
        unique=True
    )

    def __str__(self):
        return self.code

    class Meta:
        db_table = 'AdminPermission'


#A
from django.utils import timezone
from datetime import timedelta

class PendingRegistration(models.Model):
    email = models.EmailField(unique=True)
    username = models.CharField(max_length=150)

    password = models.CharField(max_length=128)  # سيتم تخزينه hashed

    phone = models.CharField(max_length=10, blank=True, null=True)
    
    otp_hash = models.CharField(max_length=255)
    otp_expires_at = models.DateTimeField()

    otp_sent_at = models.DateTimeField(default=timezone.now)

    otp_attempts = models.IntegerField(default=0)  #A

    created_at = models.DateTimeField(auto_now_add=True)

    def is_expired(self):
        return timezone.now() > self.otp_expires_at

    def __str__(self):
        return self.email


class AdminAuditLog(models.Model):

    class Action(models.TextChoices):
        CREATE_ADMIN = "CREATE_ADMIN", "Create Admin"
        LIST_ADMINS = "LIST_ADMINS", "List Admins"
        EDIT_ADMIN = "EDIT_ADMIN", "Edit Admin"
        UPDATE_ADMIN_PERMISSIONS = (
            "UPDATE_ADMIN_PERMISSIONS", "Update Admin Permissions"
        )
        DEACTIVATE_ADMIN = "DEACTIVATE_ADMIN", "Deactivate Admin"
        REACTIVATE_ADMIN = "REACTIVATE_ADMIN", "Reactivate Admin"      
        LIST_STUDENTS = "LIST_STUDENTS", "List Students"
        VIEW_STUDENT_DETAILS = "VIEW_STUDENT_DETAILS", "View Student Details"
        EDIT_STUDENT = "EDIT_STUDENT", "Edit Student"
        DEACTIVATE_STUDENT = "DEACTIVATE_STUDENT", "Deactivate Student"
        REACTIVATE_STUDENT = "REACTIVATE_STUDENT", "Reactivate Student"

        LIST_STUDENT_COURSES = "LIST_STUDENT_COURSES", "List Student Courses"
        VIEW_COURSE_DETAILS = "VIEW_COURSE_DETAILS", "View Course Details"
        CREATE_COURSE = "CREATE_COURSE", "Create Course"
        EDIT_COURSE = "EDIT_COURSE", "Edit Course"
        DELETE_COURSE = "DELETE_COURSE", "Delete Course"

        LIST_COURSE_LECTURES = "LIST_COURSE_LECTURES", "List Course Lectures"
        VIEW_LECTURE_DETAILS = "VIEW_LECTURE_DETAILS", "View Lecture Details"
        CREATE_LECTURE = "CREATE_LECTURE", "Create Lecture"
        EDIT_LECTURE = "EDIT_LECTURE", "Edit Lecture"
        DELETE_LECTURE = "DELETE_LECTURE", "Delete Lecture"
        VIEW_LECTURE_FILE = "VIEW_LECTURE_FILE", "View Lecture File"

    class Status(models.TextChoices):
        SUCCESS = "SUCCESS", "Success"
        FAILED = "FAILED", "Failed"

    class TargetType(models.TextChoices):
        ADMIN = "ADMIN", "Admin"
        STUDENT = "STUDENT", "Student"
        COURSE = "COURSE", "Course"
        LECTURE = "LECTURE", "Lecture"

    action = models.CharField(
        max_length=40,
        choices=Action.choices,
    )

    status = models.CharField(
        max_length=10,
        choices=Status.choices,
    )

    actor_id = models.UUIDField()
    actor_username = models.CharField(max_length=150)

    actor_role = models.CharField(
        max_length=20,
        choices=User.Role.choices,
    )

    target_type = models.CharField(
        max_length=20,
        choices=TargetType.choices,
    )

    target_id = models.UUIDField(
        null=True,
        blank=True,
    )

    target_username = models.CharField(
        max_length=150,
        null=True,
        blank=True,
    )

    changes = models.JSONField(default=dict, blank=True)

    reason = models.CharField(
        max_length=255,
        blank=True,
        default="",
    )

    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.action} - {self.status}"

    class Meta:
        db_table = "AdminAuditLog"
        ordering = ["-created_at", "-id"]


class StudentUploadAuditLog(models.Model):

    class Service(models.TextChoices):
        COURSE = "COURSE", "Course"
        CHATBOT = "CHATBOT", "Chatbot"
        STT = "STT", "Speech to Text"
        QUIZ = "QUIZ", "Quiz"

    class Status(models.TextChoices):
        SUCCESS = "SUCCESS", "Success"
        FAILED = "FAILED", "Failed"

    user_id = models.UUIDField()
    student_id = models.UUIDField()

    service = models.CharField(
        max_length=20,
        choices=Service.choices,
    )

    files = models.JSONField(default=list, blank=True)

    status = models.CharField(
        max_length=10,
        choices=Status.choices,
    )

    status_code = models.PositiveSmallIntegerField()

    reason = models.CharField(
        max_length=255,
        blank=True,
        default="",
    )

    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.service} - {self.status}"

    class Meta:
        db_table = "StudentUploadAuditLog"
        ordering = ["-created_at", "-id"]


class PasswordResetOTP(models.Model):
    user = models.OneToOneField(
        User,
        on_delete=models.CASCADE,
        related_name="password_reset_otp",
    )

    otp_hash = models.CharField(max_length=255, blank=True)
    otp_expires_at = models.DateTimeField()
    otp_sent_at = models.DateTimeField()
    otp_attempts = models.PositiveSmallIntegerField(default=0)

    account_updated_at = models.DateTimeField()

    send_window_started_at = models.DateTimeField()
    send_count = models.PositiveSmallIntegerField(default=1)

    used_at = models.DateTimeField(null=True, blank=True)