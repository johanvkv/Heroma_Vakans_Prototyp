import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useRole } from './RoleContext';

/**
 * Header role selector (Phase 2, Step 3). Mode B — native markup + our CSS classes + Font Awesome.
 * Trigger shows the current role; the dropdown lists all roles alphabetically (Admin pre-selected)
 * with a check on the active one. Opening user settings stays on the separate user-icon button.
 */
export const RoleSelector: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { roles, selectedRoleId, selectedRole, setSelectedRoleId, selectedOrganisation, setSelectedOrganisation, carePersonas, selectedCarePersona, setSelectedCarePersonaId } = useRole();
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  if (location.pathname.startsWith('/vikariehantering/schema')) {
    return (
      <div className="employee-actions-menu-wrapper care-persona-switcher" ref={wrapperRef}>
        <button type="button" className="nav-btn care-persona-trigger" onClick={() => setIsOpen(!isOpen)} aria-haspopup="menu" aria-expanded={isOpen} aria-label="Byt testperson och behörighet">
          <i className="fa-solid fa-user-shield" aria-hidden="true" />
          <span>Agera som: {selectedCarePersona.name}</span>
          <i className="fa-solid fa-chevron-down small" aria-hidden="true" />
        </button>
        {isOpen && <div className="employee-actions-flyout care-persona-flyout" role="menu" aria-label="Välj testperson">
          <div className="role-selector-organisation-heading">Testperson och behörighet</div>
          {carePersonas.map(persona => <button key={persona.id} type="button" className="employee-actions-item care-persona-item" role="menuitemradio" aria-checked={persona.id === selectedCarePersona.id} onClick={() => { setSelectedCarePersonaId(persona.id); setIsOpen(false); }}>
            <i className={`fa-solid fa-check me-2${persona.id === selectedCarePersona.id ? '' : ' invisible'}`} aria-hidden="true" />
            <span><strong>{persona.name}</strong><small>{persona.title} · {persona.scopeLabel}</small></span>
          </button>)}
        </div>}
      </div>
    );
  }

  return (
    <div className="employee-actions-menu-wrapper" ref={wrapperRef}>
      <button
        className="nav-btn hide-mobile"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-label="Byt roll"
        data-wizard-target="user-profile-btn"
      >
        <span>{selectedRole.label}</span>
        <i className="fa-solid fa-chevron-down small"></i>
      </button>

      {isOpen && (
        <div className="employee-actions-flyout" role="menu">
          {roles.map((role) => (
            <button
              key={role.id}
              className="employee-actions-item"
              role="menuitemradio"
              aria-checked={role.id === selectedRoleId}
              onClick={() => {
                setSelectedRoleId(role.id);
                setIsOpen(false);
              }}
            >
              <i
                className={`fa-solid fa-check me-2${role.id === selectedRoleId ? '' : ' invisible'}`}
                aria-hidden="true"
              ></i>
              <span>{role.label}</span>
            </button>
          ))}
          {selectedRoleId === 'admin' && (
            <div className="role-selector-organisation" role="group" aria-label="Prototypscenario">
              <div className="role-selector-organisation-heading">Prototypscenario</div>
              {[
                { id: 'clinic' as const, label: 'Medicinkliniken' },
                { id: 'school' as const, label: 'Rektorsområde Väster' },
                { id: 'schoolTimeline' as const, label: 'Rektorsområde Väster – testkopia' },
              ].map(organisation => (
                <button
                  key={organisation.id}
                  className="employee-actions-item"
                  role="menuitemradio"
                  aria-checked={selectedOrganisation === organisation.id}
                  onClick={() => setSelectedOrganisation(organisation.id)}
                >
                  <i className={`fa-solid fa-check me-2${selectedOrganisation === organisation.id ? '' : ' invisible'}`} aria-hidden="true" />
                  <span>{organisation.label}</span>
                </button>
              ))}
              <div className="role-selector-organisation-heading">Admin</div>
              <button
                className="employee-actions-item"
                role="menuitem"
                onClick={() => {
                  navigate('/vikariehantering/avdelningsvy');
                  setIsOpen(false);
                }}
              >
                <i className="fa-solid fa-people-roof me-2" aria-hidden="true" />
                <span>Bemanning på avdelningen</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
