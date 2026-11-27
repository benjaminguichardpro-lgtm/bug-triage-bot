variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
}

variable "name_prefix" {
  description = "Prefix for every resource name."
  type        = string
  default     = "bug-triage-bot"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.name_prefix))
    error_message = "Use 2 to 31 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "alarm_email" {
  description = "Email address that receives dead-letter queue alarms."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alarm_email))
    error_message = "Enter a valid email address."
  }
}

variable "worker_timeout_seconds" {
  description = "Timeout of the queue consumer. The queue hides a message for six times this long."
  type        = number
  default     = 60
}

variable "max_receive_count" {
  description = "Delivery attempts before a message moves to the dead-letter queue."
  type        = number
  default     = 3
}
