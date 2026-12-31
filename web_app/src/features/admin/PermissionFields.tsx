import { useTranslation } from 'react-i18next';
import { Checkbox } from '../../shared/ui/Checkbox';
import { COURSE_PERMISSIONS, STUDENT_PERMISSIONS } from './permissions';

interface PermissionFieldsProps {
  value: readonly string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}

/** What an admin may do, and what is missing for it: courses are on the page of a student. */
export function PermissionFields({ value, onChange, disabled }: PermissionFieldsProps) {
  const { t } = useTranslation();
  const without = (view: string, codes: readonly string[]) => !value.includes(view) && codes.some((code) => code !== view && value.includes(code));
  const missing = [
    without('VIEW_STUDENTS', [...STUDENT_PERMISSIONS, ...COURSE_PERMISSIONS]) && t('adminPanel.permissions.needsView', { view: t('adminPanel.permissions.VIEW_STUDENTS') }),
    without('VIEW_COURSES', COURSE_PERMISSIONS) && t('adminPanel.permissions.needsViewCourses', { view: t('adminPanel.permissions.VIEW_COURSES') }),
  ].filter(Boolean);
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
              label={t(`adminPanel.permissions.${code}`)}
            />
          ))}
        </div>
      ))}
      <div role="status" className="flex flex-col gap-1 text-body-sm text-on-surface-variant empty:hidden">
        {missing.map((text) => (
          <p key={String(text)}>{text}</p>
        ))}
      </div>
    </fieldset>
  );
}
