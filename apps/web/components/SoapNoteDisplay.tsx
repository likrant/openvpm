import { useTranslations } from "next-intl";
interface SoapNoteDisplayProps {
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
}

export function SoapNoteDisplay({
  subjective,
  objective,
  assessment,
  plan,
}: SoapNoteDisplayProps) {
  const tr = useTranslations("soapNoteDisplay");
  return (
    <div className="space-y-6">
      {subjective && (
        <div>
          <h4 className="font-semibold text-sm mb-2">{tr("subjective")}</h4>
          <div
            className="prose prose-sm max-w-none text-foreground"
            dangerouslySetInnerHTML={{ __html: subjective }}
          />
        </div>
      )}

      {objective && (
        <div>
          <h4 className="font-semibold text-sm mb-2">{tr("objective")}</h4>
          <div
            className="prose prose-sm max-w-none text-foreground"
            dangerouslySetInnerHTML={{ __html: objective }}
          />
        </div>
      )}

      {assessment && (
        <div>
          <h4 className="font-semibold text-sm mb-2">{tr("assessment")}</h4>
          <div
            className="prose prose-sm max-w-none text-foreground"
            dangerouslySetInnerHTML={{ __html: assessment }}
          />
        </div>
      )}

      {plan && (
        <div>
          <h4 className="font-semibold text-sm mb-2">{tr("plan")}</h4>
          <div
            className="prose prose-sm max-w-none text-foreground"
            dangerouslySetInnerHTML={{ __html: plan }}
          />
        </div>
      )}
    </div>
  );
}
