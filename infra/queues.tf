resource "aws_sqs_queue" "triage_dlq" {
  name                      = "${var.name_prefix}-triage-dlq"
  message_retention_seconds = 1209600 # 14 days, the SQS maximum
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "triage" {
  name                       = "${var.name_prefix}-triage"
  visibility_timeout_seconds = 6 * var.worker_timeout_seconds
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.triage_dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

# Only the triage queue may use this dead-letter queue.
resource "aws_sqs_queue_redrive_allow_policy" "triage_dlq" {
  queue_url = aws_sqs_queue.triage_dlq.id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.triage.arn]
  })
}
