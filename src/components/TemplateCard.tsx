import { FrameThumbnail } from './FrameThumbnail';
import { Plus, X } from 'lucide-react';
import type { Template } from '../../shared/model';
export function TemplateCard({
  template: t,
  open,
  remove,
}: {
  template: Template;
  open: () => void;
  remove?: () => void;
}) {
  return (
    <article className="template-card">
      <button className="template-cover" aria-label={`Select frame ${t.name}`} onClick={open}>
        <FrameThumbnail template={t} />
      </button>
      <div className="template-info">
        <div>
          <h3>{t.name}</h3>
          <p>
            {t.width / t.dpi} × {t.height / t.dpi} in ·{' '}
            {t.layers.filter((l) => l.type === 'photo').length} photos · {t.dpi} DPI
          </p>
        </div>
        <button
          className="icon"
          title={remove ? 'Delete saved template' : 'Open sample template'}
          onClick={remove ?? open}
        >
          {remove ? <X size={16} /> : <Plus size={18} />}
        </button>
      </div>
    </article>
  );
}
