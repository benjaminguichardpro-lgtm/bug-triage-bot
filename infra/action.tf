# Runs the button a person clicked. The only function that can write to GitHub.

locals {
  action_name = "${var.name_prefix}-action"

  # Created by hand, so the value never reaches Terraform or its state.
  github_write_parameter = "/${var.name_prefix}/github-write-token"
}

resource "aws_sqs_queue" "action_dlq" {
  name                      = "${var.name_prefix}-action-dlq"
  message_retention_seconds = 1209600 # 14 days, the SQS maximum
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "action" {
  name                       = "${var.name_prefix}-action"
  visibility_timeout_seconds = 6 * var.worker_timeout_seconds
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.action_dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "action_dlq" {
  queue_url = aws_sqs_queue.action_dlq.id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.action.arn]
  })
}

resource "aws_cloudwatch_metric_alarm" "action_dlq_not_empty" {
  alarm_name        = "${var.name_prefix}-action-dlq-not-empty"
  alarm_description = "A clicked action failed and is waiting in the dead-letter queue."

  namespace   = "AWS/SQS"
  metric_name = "ApproximateNumberOfMessagesVisible"
  dimensions = {
    QueueName = aws_sqs_queue.action_dlq.name
  }

  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alarms.arn]
}

data "archive_file" "action" {
  type        = "zip"
  source_file = "${path.module}/../dist/action/index.mjs"
  output_path = "${path.module}/../dist/action.zip"
}

resource "aws_cloudwatch_log_group" "action" {
  name              = "/aws/lambda/${local.action_name}"
  retention_in_days = 14
}

resource "aws_iam_role" "action" {
  name = local.action_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "action" {
  name = "action"
  role = aws_iam_role.action.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.action.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
        Resource = aws_sqs_queue.action.arn
      },
      {
        Effect   = "Allow"
        Action   = "dynamodb:UpdateItem"
        Resource = aws_dynamodb_table.reports.arn
      },
      {
        Effect = "Allow"
        Action = "ssm:GetParameter"
        Resource = [
          "${local.parameter_arn_prefix}${local.github_write_parameter}",
          "${local.parameter_arn_prefix}${local.triage_secret_parameters.slack}",
        ]
      },
    ]
  })
}

resource "aws_lambda_function" "action" {
  function_name = local.action_name
  role          = aws_iam_role.action.arn
  runtime       = "nodejs24.x"
  handler       = "index.handler"
  memory_size   = 256
  timeout       = var.worker_timeout_seconds

  filename         = data.archive_file.action.output_path
  source_code_hash = data.archive_file.action.output_base64sha256

  environment {
    variables = {
      TABLE_NAME             = aws_dynamodb_table.reports.name
      LEASE_SECONDS          = tostring(var.worker_timeout_seconds)
      GITHUB_REPOSITORY      = var.github_repository
      GITHUB_TOKEN_PARAMETER = local.github_write_parameter
      SLACK_TOKEN_PARAMETER  = local.triage_secret_parameters.slack
    }
  }

  depends_on = [aws_cloudwatch_log_group.action, aws_iam_role_policy.action]
}

resource "aws_lambda_event_source_mapping" "action" {
  event_source_arn = aws_sqs_queue.action.arn
  function_name    = aws_lambda_function.action.arn
  batch_size       = 1

  scaling_config {
    maximum_concurrency = 2
  }

  depends_on = [aws_iam_role_policy.action]
}
