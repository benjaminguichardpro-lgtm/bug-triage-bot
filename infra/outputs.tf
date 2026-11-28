output "triage_queue_url" {
  description = "URL of the triage queue."
  value       = aws_sqs_queue.triage.url
}

output "triage_dlq_url" {
  description = "URL of the triage dead-letter queue."
  value       = aws_sqs_queue.triage_dlq.url
}

output "slack_request_url" {
  description = "Request URL to put in the Slack app manifest."
  value       = aws_lambda_function_url.ingress.function_url
}

output "signing_secret_parameter" {
  description = "Name of the SSM parameter to create with the Slack signing secret."
  value       = local.signing_secret_parameter
}

output "triage_secret_parameters" {
  description = "Names of the SSM parameters to create for the triage worker."
  value       = local.triage_secret_parameters
}

output "action_dlq_url" {
  description = "URL of the action dead-letter queue."
  value       = aws_sqs_queue.action_dlq.url
}

output "github_write_parameter" {
  description = "Name of the SSM parameter to create with the GitHub write token."
  value       = local.github_write_parameter
}
