output "triage_queue_url" {
  description = "URL of the triage queue."
  value       = aws_sqs_queue.triage.url
}

output "triage_dlq_url" {
  description = "URL of the triage dead-letter queue."
  value       = aws_sqs_queue.triage_dlq.url
}
