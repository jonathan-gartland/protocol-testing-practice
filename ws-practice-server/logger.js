// Structured JSON logging (pino) with the active OTel span's trace_id/
// span_id mixed into every log line, so Grafana can correlate a log entry
// in Loki with its trace in Tempo.
const pino = require('pino');
const { trace, context } = require('@opentelemetry/api');

const logger = pino({
  mixin() {
    const span = trace.getSpan(context.active());
    if (!span) return {};
    const { traceId, spanId } = span.spanContext();
    return { trace_id: traceId, span_id: spanId };
  },
});

module.exports = logger;
