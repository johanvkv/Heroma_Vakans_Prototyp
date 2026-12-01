import { useSearchParams } from 'react-router';
import { AutomationProvider } from '../components/AutomationContext';
import { Schema } from './Schema';
import '../../styles/care-schema.css';

export function VikariehanteringSchema() {
  const [searchParams] = useSearchParams();
  const initialActiveView = searchParams.get('view') === 'orders' ? 'orders' : 'schema';
  return <AutomationProvider><Schema breadcrumbSectionLabel="Vikariehantering" hideMinimumStaffing useAlternativeOrganisationVisualization resourceNeedPrototype alwaysShowResourceNeeds careOrganisation initialActiveView={initialActiveView} /></AutomationProvider>;
}
