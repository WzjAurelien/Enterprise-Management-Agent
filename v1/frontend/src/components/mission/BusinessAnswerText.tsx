const BUSINESS_LABELS = [
  "交付判断",
  "履约缺口",
  "信用风险",
  "总体判断",
  "结论",
  "风险程度",
  "下一步",
  "数据缺口",
] as const;

const LABEL_PATTERN = BUSINESS_LABELS.join("|");

function answerLines(value: string): string[] {
  const normalized = value
    .trim()
    .replace(
      new RegExp(`([^\\n])(?=(?:${LABEL_PATTERN})[：:])`, "g"),
      "$1\n",
    );
  const explicitLines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (explicitLines.length > 1 || normalized.length <= 110) return explicitLines;

  const sentences = normalized
    .split(/(?<=。)/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.length > 1 ? sentences : explicitLines;
}

export function BusinessAnswerText({
  children,
  className = "",
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={`space-y-2 ${className}`}>
      {answerLines(children).map((line, index) => {
        const labelMatch = line.match(
          new RegExp(`^(${LABEL_PATTERN})[\uff1a:]\\s*(.*)$`),
        );
        return (
          <p key={`${index}-${line.slice(0, 24)}`}>
            {labelMatch ? (
              <>
                <span className="font-semibold text-ink">{labelMatch[1]}：</span>
                {labelMatch[2]}
              </>
            ) : (
              line
            )}
          </p>
        );
      })}
    </div>
  );
}
