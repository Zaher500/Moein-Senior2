import { useTranslation } from 'react-i18next';
import { Checkbox } from '../../shared/ui/Checkbox';
import { COURSES_PAGE } from './courses';
import { COURSE_PERMISSIONS, STUDENT_PERMISSIONS } from './permissions';

interface PermissionFieldsProps {
  value: readonly string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}

/** What an admin may do. The ones for courses are saved like the others, but have no pages yet. */
export function PermissionFields({ value, onChange, disabled }: PermissionFieldsProps) {
  const { t } = useTranslation();
  const blind = !value.includes('VIEW_STUDENTS') && (value.includes('EDIT_STUDENTS') || value.includes('DELETE_STUDENTS'));
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-4">
      <legend className="mb-2 text-label-md text-on-surface">{t('adminPanel.permissions.title')}</legend>
      {[STUDENT_PERMISSIONS, COURSE_PERMISSIONS].map((group) => (
        <div key={group[0]} className="flex flex-col gap-1">
          {group.map((code) => (
            <Checkbox
              key={code}
              value={code}
              checked={value.includes(code)}
              onChange={(event) => onChange(event.target.checked ? [...value, code] : value.filter((other) => other !== code))}
              className="min-h-9"
              label={
                <span className="flex flex-wrap items-center gap-x-2">
                  {t(`adminPanel.permissions.${code}`)}
                  {!COURSES_PAGE && (COURSE_PERMISSIONS as readonly string[]).includes(code) && <span className="rounded-sm bg-surface-container-high px-1.5 py-0.5 text-body-sm text-on-surface-variant">{t('adminPanel.permissions.soon')}</span>}
                </span>
              }
            />
          ))}
        </div>
      ))}
      <p role="status" className="text-body-sm text-on-surface-variant empty:hidden">
        {blind && t('adminPanel.permissions.needsView', { view: t('adminPanel.permissions.VIEW_STUDENTS') })}
      </p>
    </fieldset>
  );
}
