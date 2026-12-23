export interface WorkerMetricsSnapshot {
  readonly jobsProcessedTotal: number;
  readonly activeJobs: number;
  readonly dlqTotal: number;
  readonly infraErrorsTotal: number;
  readonly verdictsByStatus: Readonly<Record<string, number>>;
  readonly jobDurationMsSum: number;
  readonly jobDurationMsMax: number;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

export class WorkerMetricsRegistry {
  private jobsProcessedTotal = 0;
  private activeJobs = 0;
  private dlqTotal = 0;
  private infraErrorsTotal = 0;
  private jobDurationMsSum = 0;
  private jobDurationMsMax = 0;
  private readonly verdictsByStatus = new Map<string, number>();

  public incrementActiveJobs(): void {
    this.activeJobs += 1;
  }

  public decrementActiveJobs(): void {
    this.activeJobs = Math.max(0, this.activeJobs - 1);
  }

  public recordJobCompleted(status: string, durationMs: number): void {
    this.jobsProcessedTotal += 1;
    this.verdictsByStatus.set(status, (this.verdictsByStatus.get(status) ?? 0) + 1);
    const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
    this.jobDurationMsSum += safeDuration;
    if (safeDuration > this.jobDurationMsMax) {
      this.jobDurationMsMax = safeDuration;
    }
  }

  public recordDeadLetter(): void {
    this.dlqTotal += 1;
  }

  public recordInfraError(): void {
    this.infraErrorsTotal += 1;
  }

  public getSnapshot(): WorkerMetricsSnapshot {
    return {
      jobsProcessedTotal: this.jobsProcessedTotal,
      activeJobs: this.activeJobs,
      dlqTotal: this.dlqTotal,
      infraErrorsTotal: this.infraErrorsTotal,
      verdictsByStatus: Object.fromEntries(this.verdictsByStatus.entries()),
      jobDurationMsSum: this.jobDurationMsSum,
      jobDurationMsMax: this.jobDurationMsMax,
    };
  }

  public toPrometheusText(): string {
    const lines: string[] = [
      '# HELP devarena_judge_jobs_processed_total Total judge jobs completed.',
      '# TYPE devarena_judge_jobs_processed_total counter',
      `devarena_judge_jobs_processed_total ${this.jobsProcessedTotal}`,
      '# HELP devarena_judge_active_jobs Currently executing judge jobs.',
      '# TYPE devarena_judge_active_jobs gauge',
      `devarena_judge_active_jobs ${this.activeJobs}`,
      '# HELP devarena_judge_dlq_total Total judge jobs routed to dead-letter queue.',
      '# TYPE devarena_judge_dlq_total counter',
      `devarena_judge_dlq_total ${this.dlqTotal}`,
      '# HELP devarena_judge_infra_errors_total Total sandbox/infrastructure execution errors.',
      '# TYPE devarena_judge_infra_errors_total counter',
      `devarena_judge_infra_errors_total ${this.infraErrorsTotal}`,
      '# HELP devarena_judge_job_duration_ms_sum Cumulative judge job duration in milliseconds.',
      '# TYPE devarena_judge_job_duration_ms_sum counter',
      `devarena_judge_job_duration_ms_sum ${this.jobDurationMsSum.toFixed(2)}`,
      '# HELP devarena_judge_job_duration_ms_max Maximum observed judge job duration in milliseconds.',
      '# TYPE devarena_judge_job_duration_ms_max gauge',
      `devarena_judge_job_duration_ms_max ${this.jobDurationMsMax.toFixed(2)}`,
      '# HELP devarena_judge_verdicts_total Judge verdicts emitted by status.',
      '# TYPE devarena_judge_verdicts_total counter',
    ];

    for (const [status, count] of [...this.verdictsByStatus.entries()].sort()) {
      lines.push(`devarena_judge_verdicts_total{status="${escapeLabel(status)}"} ${count}`);
    }

    return `${lines.join('\n')}\n`;
  }
}
