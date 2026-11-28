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

variable "slack_channel_id" {
  description = "ID of the single Slack channel to watch, for example C0123456789."
  type        = string

  validation {
    condition     = can(regex("^[CG][A-Z0-9]{6,}$", var.slack_channel_id))
    error_message = "Use the channel ID (starts with C or G), not the channel name."
  }
}

variable "github_repository" {
  description = "The one repository to triage into, as owner/name."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "Use the form owner/name, not a URL."
  }
}

variable "openai_model" {
  description = "OpenAI model that drafts issues. It must support Structured Outputs and reasoning effort."
  type        = string
  default     = "gpt-6-luna"
}

variable "worker_timeout_seconds" {
  description = "Timeout of the queue consumer. The queue hides a message for six times this long."
  type        = number
  default     = 60

  validation {
    condition     = var.worker_timeout_seconds >= 60 && var.worker_timeout_seconds <= 900
    error_message = "Use 60 to 900 seconds: the external calls can take up to 50."
  }
}

variable "max_receive_count" {
  description = "Delivery attempts before a message moves to the dead-letter queue."
  type        = number
  default     = 3
}
