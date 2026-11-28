# Receives Slack events: checks the signature, queues the message, answers fast.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  ingress_name = "${var.name_prefix}-ingress"

  # Created by hand, so the value never reaches Terraform or its state.
  signing_secret_parameter = "/${var.name_prefix}/slack-signing-secret"
  signing_secret_arn       = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.signing_secret_parameter}"
}

# Run "pnpm build" before Terraform.
data "archive_file" "ingress" {
  type        = "zip"
  source_file = "${path.module}/../dist/ingress/index.mjs"
  output_path = "${path.module}/../dist/ingress.zip"
}

resource "aws_cloudwatch_log_group" "ingress" {
  name              = "/aws/lambda/${local.ingress_name}"
  retention_in_days = 14
}

resource "aws_iam_role" "ingress" {
  name = local.ingress_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# Everything this function may do, and nothing else.
resource "aws_iam_role_policy" "ingress" {
  name = "ingress"
  role = aws_iam_role.ingress.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.ingress.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = "sqs:SendMessage"
        Resource = [aws_sqs_queue.triage.arn, aws_sqs_queue.action.arn]
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = local.signing_secret_arn
      },
    ]
  })
}

resource "aws_lambda_function" "ingress" {
  function_name = local.ingress_name
  role          = aws_iam_role.ingress.arn
  runtime       = "nodejs24.x"
  handler       = "index.handler"
  memory_size   = 256 # more memory also means more CPU, so a shorter cold start
  timeout       = 10

  filename         = data.archive_file.ingress.output_path
  source_code_hash = data.archive_file.ingress.output_base64sha256

  environment {
    variables = {
      QUEUE_URL                = aws_sqs_queue.triage.url
      ACTIONS_QUEUE_URL        = aws_sqs_queue.action.url
      SIGNING_SECRET_PARAMETER = local.signing_secret_parameter
      SLACK_CHANNEL_ID         = var.slack_channel_id
    }
  }

  depends_on = [aws_cloudwatch_log_group.ingress, aws_iam_role_policy.ingress]
}

# Public on purpose: Slack cannot sign AWS requests. The code checks Slack's signature.
resource "aws_lambda_function_url" "ingress" {
  function_name      = aws_lambda_function.ingress.function_name
  authorization_type = "NONE"
}

# A public function URL needs both permissions.
resource "aws_lambda_permission" "ingress_url" {
  statement_id           = "AllowPublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.ingress.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "ingress_invoke" {
  statement_id             = "AllowInvokeViaFunctionUrl"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.ingress.function_name
  principal                = "*"
  invoked_via_function_url = true
}
