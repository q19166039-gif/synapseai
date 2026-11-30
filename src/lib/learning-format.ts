function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function choiceText(value: unknown): string {
  const choice = asRecord(value);
  const content = typeof choice?.content === "string" ? choice.content : "";
  return content || "(选项内容缺失)";
}

/** 只格式化已保存的答题快照，不用于重新判题。 */
export function formatAttemptAnswer(value: unknown): string {
  const answer = asRecord(value);
  if (!answer) return "（无答案快照）";
  if (answer.kind === "single") return choiceText(answer.choice);
  if (answer.kind === "multiple") {
    const choices = Array.isArray(answer.choices) ? answer.choices : [];
    return choices.length ? choices.map(choiceText).join("；") : "（未选择选项）";
  }
  if (answer.kind === "boolean") return answer.value === true ? "正确" : answer.value === false ? "错误" : "（答案缺失）";
  if (answer.kind === "fill") return typeof answer.text === "string" && answer.text.trim() ? answer.text : "（未填写）";
  return "（未知答案格式）";
}

export function formatCorrectAnswer(value: unknown): string {
  const answer = asRecord(value);
  if (!answer) return "（无标准答案快照）";
  if (answer.kind === "single") return answer.choice ? choiceText(answer.choice) : "（标准答案缺失）";
  if (answer.kind === "multiple") {
    const choices = Array.isArray(answer.choices) ? answer.choices : [];
    return choices.length ? choices.map(choiceText).join("；") : "（标准答案缺失）";
  }
  if (answer.kind === "boolean") return answer.value === true ? "正确" : answer.value === false ? "错误" : "（标准答案缺失）";
  if (answer.kind === "fill") {
    const answers = Array.isArray(answer.answers) ? answer.answers.filter((item): item is string => typeof item === "string") : [];
    return answers.length ? answers.join(" / ") : "（标准答案缺失）";
  }
  return "（未知答案格式）";
}
