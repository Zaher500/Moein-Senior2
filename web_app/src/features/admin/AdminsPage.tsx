import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { useContentEnter } from '../../shared/lib/usePageEnter';
import { Banner } from '../../shared/ui/Banner';
import { Button } from '../../shared/ui/Button';
import { Icon } from '../../shared/ui/Icon';
import { Menu } from '../../shared/ui/Menu';
import { EditDialog, useSavedToast } from '../settings/settingsChunk';
import { AddAdminDialog, type NewAdmin } from './AddAdminDialog';
import { editAdmin, setAdminActive, setPermissions, type Admin } from './api';
import { EditPersonDialog } from './EditPersonDialog';
import { ActiveChip, CARD_CLASS, isRefused, Loaded, PAGE_CLASS, useProblemText, useSetActive } from './parts';
import { PermissionFields } from './PermissionFields';
import { isPermission, PERMISSIONS, useCan } from './permissions';
import { useAdmins, useRefresh } from './queries';
import { TemporaryPassword } from './TemporaryPassword';

/** /admin/admins, for the main admin only. */
export function AdminsPage() {
  const { t } = useTranslation();
  const can = useCan()('MAIN_ADMIN');
  const query = useAdmins();
  const refresh = useRefresh();
  const enter = useContentEnter(!!query.data);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<NewAdmin>();
  return (
    <div className={PAGE_CLASS}>
      {can && (
        <Button icon="add" onClick={() => setAdding(true)} className="min-h-11 self-start">
          {t('adminPanel.admins.add')}
        </Button>
      )}
      <Loaded query={query} can={can}>
        {query.data?.length ? (
          <ul aria-label={t('admin.admins')} className={cn(CARD_CLASS, 'divide-y divide-outline-variant', enter)}>
            {query.data.map((admin) => (
              <AdminRow key={admin.user_id} admin={admin} />
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-body-lg text-on-surface-variant">{t('adminPanel.admins.none')}</p>
        )}
      </Loaded>
      {adding && (
        <AddAdminDialog
          onAdded={(admin) => {
            setAdding(false);
            setAdded(admin);
            refresh.admins();
          }}
          onLost={refresh.admins}
          onClose={() => setAdding(false)}
        />
      )}
      {added && <TemporaryPassword admin={added} onClose={() => setAdded(undefined)} />}
    </div>
  );
}

function AdminRow({ admin }: { admin: Admin }) {
  const { t } = useTranslation();
  const can = useCan()('MAIN_ADMIN');
  const refresh = useRefresh();
  const [open, setOpen] = useState<'edit' | 'permissions'>();
  const close = () => setOpen(undefined);
  const { user_id: id, username, email, is_active: active } = admin;
  const activity = useSetActive({ name: username, kind: 'admin', send: (next) => setAdminActive(id, next), onChanged: refresh.admins });
  const names = PERMISSIONS.filter((code) => admin.permissions.includes(code)).map((code) => t(`adminPanel.permissions.${code}`));
  return (
    <li className="flex items-start gap-2 py-4 ps-4 pe-2 sm:ps-6 sm:pe-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span dir="auto" className="min-w-0 text-body-lg font-medium text-on-surface [overflow-wrap:anywhere]">
            {username}
          </span>
          <ActiveChip active={active} />
        </div>
        <span dir="ltr" className="text-body-sm text-on-surface-variant text-align-match-parent [overflow-wrap:anywhere]">
          {email}
        </span>
        <p className="mt-1 text-body-md text-on-surface">{names.length ? names.join(t('adminPanel.permissions.comma')) : t('adminPanel.permissions.none')}</p>
        {admin.must_change_password && (
          <p className="mt-1 flex items-center gap-1.5 text-body-sm text-on-surface-variant">
            <Icon name="info" size={16} />
            {t('adminPanel.admins.temporary')}
          </p>
        )}
      </div>
      {can && (
        <Menu
          label={t('common.optionsFor', { name: username })}
          items={[
            { label: t('adminPanel.admins.edit'), icon: 'edit', onSelect: () => setOpen('edit') },
            { label: t('adminPanel.admins.permissions'), icon: 'settings', onSelect: () => setOpen('permissions') },
            active
              ? { label: t('adminPanel.deactivate'), icon: 'close', onSelect: activity.deactivate, danger: true }
              : { label: t('adminPanel.reactivate'), icon: 'undo', onSelect: activity.reactivate },
          ]}
        />
      )}
      {activity.question}
      {open === 'edit' && (
        <EditPersonDialog
          title={t('adminPanel.admins.edit')}
          saved={{ username, email }}
          hints={{ username: t('adminPanel.admins.nameHint') }}
          send={(changes) => editAdmin(id, changes)}
          onSaved={refresh.admins}
          onClose={close}
        />
      )}
      {open === 'permissions' && <PermissionsDialog admin={admin} onSaved={refresh.admins} onClose={close} />}
    </li>
  );
}

function PermissionsDialog({ admin, onSaved, onClose }: { admin: Admin; onSaved: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const problem = useProblemText();
  const toast = useSavedToast();
  const [before] = useState(admin.permissions);
  const [chosen, setChosen] = useState(before);
  const save = useMutation({
    networkMode: 'always',
    // All of them go along, also ones this app has no name for: what is missing is taken away.
    mutationFn: () => setPermissions(admin.user_id, [...PERMISSIONS.filter((code) => chosen.includes(code)), ...chosen.filter((code) => !isPermission(code))]),
    onSuccess: () => {
      toast.saved(t('adminPanel.permissions.saved', { name: admin.username }));
      onSaved();
      onClose();
    },
  });
  const changed = chosen.length !== before.length || chosen.some((code) => !before.includes(code));
  return (
    <EditDialog
      title={t('adminPanel.permissions.titleOf', { name: admin.username })}
      save={t('settings.save')}
      changed={changed && !isRefused(save.error)}
      busy={save.isPending}
      error={null}
      onSubmit={() => {
        toast.saving();
        save.mutate();
      }}
      onClose={onClose}
    >
      <PermissionFields value={chosen} onChange={setChosen} disabled={save.isPending} />
      {save.error && !save.isPending && <Banner tone="error">{problem(save.error)}</Banner>}
    </EditDialog>
  );
}
