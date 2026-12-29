// Entry of the lazily loaded chunk that makes a plan (see app/router.tsx and AppShell.tsx): the steps, the waiting
// page, and the message when the plan is ready. .size-limit.json measures newPlanChunk-*.js.
import './newPlanI18n';
// What it shares with the plans' own pages stays in their file, so the list needs one file and not two.
import './plansChunk';

export { JobPage } from './JobPage';
export { NewPlanPage } from './NewPlanPage';
export { PlanWatch } from './PlanWatch';
