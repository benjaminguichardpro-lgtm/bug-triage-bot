# Reads the queue, drafts an issue and replies in Slack. It can only read GitHub.

locals {
  triage_name = "${var.name_prefix}-triage"

  # Created by hand, so the values never reach Terraform or its state.
  triage_secret_parameters = {
    github = "/${var.name_prefix}/github-read-token"
    openai = "/${var.name_prefix}/openai-api-key"
    slack  = "/${var.name_prefix}/slack-bot-token"
  }
  parameter_arn_prefix = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter"
}

# One item per report: stops duplicate replies and keeps the draft for the buttons.
resource "aws_dynamodb_table" "reports" {
  name         = "${var.name_prefix}-reports"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "reportId"

  attribute {
    name = "reportId"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
}

data "archive_file" "triage" {
  type        = "zip"
  source_file = "${path.module}/../dist/triage/index.mjs"
  output_path = "${path.module}/../dist/triage.zip"
}

resource "aws_cloudwatch_log_group" "triage" {
  name              = "/aws/lambda/${local.triage_name}"
  retention_in_days = 14
}

resource "aws_iam_role" "triage" {
  name = local.triage_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "triage" {
  name = "triage"
  role = aws_iam_role.triage.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.triage.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
        Resource = aws_sqs_queue.triage.arn
      },
      {
        Effect   = "Allow"
        Action   = "dynamodb:UpdateItem"
        Resource = aws_dynamodb_table.reports.arn
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = [for name in values(local.triage_secret_parameters) : "${local.parameter_arn_prefix}${name}"]
      },
    ]
  })
}

resource "aws_lambda_function" "triage" {
  function_name = local.triage_name
  role          = aws_iam_role.triage.arn
  runtime       = "nodejs24.x"
  handler       = "index.handler"
  memory_size   = 256
  timeout       = var.worker_timeout_seconds

  filename         = data.archive_file.triage.output_path
  source_code_hash = data.archive_file.triage.output_base64sha256

  environment {
    variables = {
      TABLE_NAME             = aws_dynamodb_table.reports.name
      LEASE_SECONDS          = tostring(var.worker_timeout_seconds)
      GITHUB_REPOSITORY      = var.github_repository
      OPENAI_MODEL           = var.openai_model
      GITHUB_TOKEN_PARAMETER = local.triage_secret_parameters.github
      OPENAI_KEY_PARAMETER   = local.triage_secret_parameters.openai
      SLACK_TOKEN_PARAMETER  = local.triage_secret_parameters.slack
    }
  }

  depends_on = [aws_cloudwatch_log_group.triage, aws_iam_role_policy.triage]
}

resource "aws_lambda_event_source_mapping" "triage" {
  event_source_arn = aws_sqs_queue.triage.arn
  function_name    = aws_lambda_function.triage.arn
  batch_size       = 1

  # Bounds parallel model calls, hence cost. 2 is the lowest value allowed.
  scaling_config {
    maximum_concurrency = 2
  }

  depends_on = [aws_iam_role_policy.triage]
}
