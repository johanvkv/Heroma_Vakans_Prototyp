import React, { createContext, useContext, useMemo, useState } from 'react';
import { ROLES, DEFAULT_ROLE_ID, getRoleById, Role } from '../../data/roles';
import { CARE_PERSONAS, DEFAULT_CARE_PERSONA_ID, type CarePersona } from '../../data/careOrganisation';

/**
 * Legacy roles remain available to the existing scenarios. Care personas
 * determine visible units and staffing actions in the municipal care scenario.
 */
interface RoleContextValue {
  /** Roles in display order: alphabetical by label (Swedish). */
  roles: Role[];
  selectedRoleId: string;
  selectedRole: Role;
  setSelectedRoleId: (id: string) => void;
  selectedOrganisation: 'clinic' | 'school' | 'schoolTimeline';
  setSelectedOrganisation: (organisation: 'clinic' | 'school' | 'schoolTimeline') => void;
  carePersonas: CarePersona[];
  selectedCarePersona: CarePersona;
  setSelectedCarePersonaId: (id: string) => void;
}

const RoleContext = createContext<RoleContextValue | undefined>(undefined);

export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedRoleId, setSelectedRoleId] = useState<string>(DEFAULT_ROLE_ID);
  const [selectedOrganisation, setSelectedOrganisation] = useState<'clinic' | 'school' | 'schoolTimeline'>('clinic');
  const [selectedCarePersonaId, setSelectedCarePersonaId] = useState(DEFAULT_CARE_PERSONA_ID);

  const roles = useMemo(
    () => [...ROLES].sort((a, b) => a.label.localeCompare(b.label, 'sv')),
    [],
  );

  const selectedRole = getRoleById(selectedRoleId) ?? roles[0];
  const selectedCarePersona = CARE_PERSONAS.find(persona => persona.id === selectedCarePersonaId) ?? CARE_PERSONAS[0];

  const value: RoleContextValue = { roles, selectedRoleId, selectedRole, setSelectedRoleId, selectedOrganisation, setSelectedOrganisation, carePersonas: CARE_PERSONAS, selectedCarePersona, setSelectedCarePersonaId };
  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
};

export function useRole(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error('useRole must be used within a RoleProvider');
  return ctx;
}
