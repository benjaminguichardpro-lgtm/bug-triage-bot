resource "aws_sns_topic" "alarms" {
  name = "${var.name_prefix}-alarms"
}

# AWS sends a confirmation email. Nothing is delivered until it is accepted.
resource "aws_sns_topic_subscription" "alarm_email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "triage_dlq_not_empty" {
  alarm_name        = "${var.name_prefix}-triage-dlq-not-empty"
  alarm_description = "A message failed processing and is waiting in the dead-letter queue."

  namespace   = "AWS/SQS"
  metric_name = "ApproximateNumberOfMessagesVisible"
  dimensions = {
    QueueName = aws_sqs_queue.triage_dlq.name
  }

  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alarms.arn]
}
