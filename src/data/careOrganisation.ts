/** Synthetic municipal care organisation used by the staffing prototype. */
export type CareService = 'boende' | 'hemtjanst' | 'lss' | 'socialpsykiatri' | 'hsl' | 'ledning' | 'bemanning';
export type CareRegion = 'centrum' | 'norr' | 'soder' | 'ytter-vast' | 'ytter-ost' | 'kommun';
export type CareShift = 'day' | 'evening' | 'night';
export type CarePermission = 'assess' | 'staff' | 'manage';
export type PoolKind = 'fixed' | 'hourly' | 'retired';

export interface CareUnit {
  id: string;
  name: string;
  service: CareService;
  region: CareRegion;
  kind: string;
  places?: number;
  roles: Record<string, number>;
  weekday: Record<CareShift, number>;
  weekend: Record<CareShift, number>;
  poolKind?: PoolKind;
}

export interface CarePerson {
  id: string;
  name: string;
  role: string;
  unitId: string;
  poolKind?: PoolKind;
  preferredRegion: CareRegion;
  available: boolean;
}

export interface CarePersona {
  id: string;
  name: string;
  title: string;
  scopeLabel: string;
  services?: CareService[];
  regions?: CareRegion[];
  unitIds?: string[];
  permissions: CarePermission[];
}

export interface CareNeed {
  id: string;
  unitId: string;
  role: string;
  shift: CareShift;
  date: string;
  status: 'submitted' | 'approved' | 'assigned';
  substituteId?: string;
}

export const CARE_SERVICE_LABELS: Record<CareService, string> = {
  boende: 'Särskilt boende och korttid',
  hemtjanst: 'Hemtjänst och nattpatrull',
  lss: 'LSS och funktionsstöd',
  socialpsykiatri: 'Socialpsykiatri',
  hsl: 'Kommunal hälso- och sjukvård',
  ledning: 'Ledning och centrala funktioner',
  bemanning: 'Central bemanning och vikarier',
};

export const CARE_REGIONS: Array<{ id: CareRegion; label: string; parent?: string }> = [
  { id: 'centrum', label: 'Centrum' },
  { id: 'norr', label: 'Norr' },
  { id: 'soder', label: 'Söder' },
  { id: 'ytter-vast', label: 'Västra ytterområdet', parent: 'ytter' },
  { id: 'ytter-ost', label: 'Östra ytterområdet', parent: 'ytter' },
  { id: 'kommun', label: 'Kommunövergripande' },
];

const shift = (day: number, evening: number, night: number): Record<CareShift, number> => ({ day, evening, night });
const units: CareUnit[] = [];
function add(id: string, name: string, service: CareService, region: CareRegion, kind: string, roles: Record<string, number>, weekday: Record<CareShift, number>, weekend = weekday, places?: number, poolKind?: PoolKind) {
  units.push({ id, name, service, region, kind, roles, weekday, weekend, places, poolKind });
}

const ordinaryHomes: Array<[string, CareRegion]> = [
  ['Tallgården', 'centrum'], ['Björkhöjden', 'centrum'], ['Solgården', 'norr'],
  ['Ekgården', 'soder'], ['Strandgården', 'soder'], ['Ängslyckan', 'ytter-vast'],
];
ordinaryHomes.forEach(([name, region], index) => add(`boende-aldre-${index + 1}`, name, 'boende', region, 'Äldreboende',
  { Undersköterska: 45, Vårdbiträde: 14, Aktivitetsledare: 2, Servicemedarbetare: 2, Samordnare: 1 }, shift(14, 10, 4), shift(14, 10, 4), 72));
([['Lärkbacken', 'centrum'], ['Norrliden', 'norr'], ['Södra demensboendet', 'soder']] as Array<[string, CareRegion]>).forEach(([name, region], index) =>
  add(`boende-demens-${index + 1}`, name, 'boende', region, 'Demensboende',
    { Undersköterska: 39, Vårdbiträde: 11, Aktivitetsledare: 1, Servicemedarbetare: 2, Samordnare: 1 }, shift(10, 7, 3), shift(10, 7, 3), 48));
add('boende-korttid-1', 'Korttid Centrum', 'boende', 'centrum', 'Korttidsboende',
  { Undersköterska: 17, Vårdbiträde: 6, Aktivitetsledare: 2, Servicemedarbetare: 1, Samordnare: 1 }, shift(6, 4, 2), shift(6, 4, 2), 24);
add('boende-korttid-2', 'Korttid Norr', 'boende', 'norr', 'Korttidsboende',
  { Undersköterska: 16, Vårdbiträde: 7, Aktivitetsledare: 3, Servicemedarbetare: 1 }, shift(6, 4, 2), shift(6, 4, 2), 24);

const homeRegions: CareRegion[] = ['centrum', 'centrum', 'centrum', 'norr', 'norr', 'norr', 'soder', 'soder', 'soder', 'ytter-vast', 'ytter-vast', 'ytter-ost'];
homeRegions.forEach((region, index) => add(`hemtjanst-${index + 1}`, `Hemtjänst ${CARE_REGIONS.find(item => item.id === region)?.label} ${homeRegions.slice(0, index + 1).filter(item => item === region).length}`,
  'hemtjanst', region, 'Hemtjänstteam', index % 2 === 0
    ? { Undersköterska: 27, Vårdbiträde: 13, Planerare: 1, Teamledare: 1 }
    : { Undersköterska: 27, Vårdbiträde: 12, Planerare: 2, Teamledare: 1 },
  shift(12, 6, 0), shift(10, index < 8 ? 6 : 5, 0)));
[['Nattpatrull Centrum', 'centrum', 9, 3], ['Nattpatrull Norr', 'norr', 9, 3], ['Nattpatrull Söder och ytterområden', 'soder', 8, 2]].forEach(([name, region, count, nights], index) =>
  add(`nattpatrull-${index + 1}`, String(name), 'hemtjanst', region as CareRegion, 'Nattpatrull', { Undersköterska: Number(count) }, shift(0, 0, Number(nights))));

const lssRegions: CareRegion[] = ['centrum', 'norr', 'soder', 'ytter-vast', 'ytter-ost'];
Array.from({ length: 16 }, (_, index) => {
  const region = lssRegions[index < 4 ? 0 : index < 8 ? 1 : index < 12 ? 2 : index < 14 ? 3 : 4];
  add(`lss-grupp-${index + 1}`, `Gruppbostad ${CARE_REGIONS.find(item => item.id === region)?.label} ${index + 1}`, 'lss', region, 'Gruppbostad',
    { Stödassistent: 10, Stödpedagog: 2 }, shift(2, 2, 1), shift(2, 2, 1), 5);
});
(['centrum', 'centrum', 'norr', 'soder', 'soder', 'ytter-ost'] as CareRegion[]).forEach((region, index) =>
  add(`lss-service-${index + 1}`, `Servicebostad ${CARE_REGIONS.find(item => item.id === region)?.label} ${index + 1}`, 'lss', region, 'Servicebostad',
    { Stödassistent: 8, Stödpedagog: 2 }, shift(2, 2, index < 3 ? 1 : 0), shift(2, 2, index < 3 ? 1 : 0), 10));
(['centrum', 'norr', 'soder', 'ytter-vast'] as CareRegion[]).forEach((region, index) =>
  add(`lss-daglig-${index + 1}`, `Daglig verksamhet ${CARE_REGIONS.find(item => item.id === region)?.label}`, 'lss', region, 'Daglig verksamhet',
    { Stödassistent: 5, Arbetshandledare: 6 }, shift(index === 3 ? 7 : 6, 0, 0), shift(0, 0, 0), 25));
const assistanceRegions: CareRegion[] = ['centrum', 'centrum', 'centrum', 'centrum', 'centrum', 'norr', 'norr', 'norr', 'norr', 'soder', 'soder', 'soder', 'soder', 'ytter-vast', 'ytter-vast', 'ytter-vast', 'ytter-ost', 'ytter-ost'];
assistanceRegions.forEach((region, index) => add(`lss-assistans-${index + 1}`, `Personlig assistans ${String(index + 1).padStart(2, '0')}`, 'lss', region, 'Personlig assistans',
  { 'Personlig assistent': index < 12 ? 5 : 4 }, shift(index < 16 ? 1 : 0, index < 14 ? 1 : 0, index < 8 ? 1 : 0)));

(['centrum', 'norr', 'soder', 'ytter-vast'] as CareRegion[]).forEach((region, index) => add(`psykiatri-stod-${index + 1}`, `Boendestöd ${CARE_REGIONS.find(item => item.id === region)?.label}`, 'socialpsykiatri', region, 'Boendestöd',
  { Boendestödjare: 19, Samordnare: 2 }, shift(8, 3, 0), shift(3, index === 0 ? 2 : 1, 0)));
(['centrum', 'soder'] as CareRegion[]).forEach((region, index) => add(`psykiatri-boende-${index + 1}`, `Stödboende ${CARE_REGIONS.find(item => item.id === region)?.label}`, 'socialpsykiatri', region, 'Stödboende',
  { Boendestödjare: 5, Skötare: 20, Samordnare: 3 }, shift(6, 5, 2)));

(['centrum', 'norr', 'soder'] as CareRegion[]).forEach((region, index) => add(`hsl-sjukskoterska-${index + 1}`, `Sjukskötersketeam ${CARE_REGIONS.find(item => item.id === region)?.label}`, 'hsl', region, 'Sjukskötersketeam',
  { Sjuksköterska: 30 }, shift(index === 0 ? 12 : 11, index === 0 ? 3 : 2, index === 0 ? 2 : 1), shift(5, index === 0 ? 3 : 2, index === 0 ? 2 : 1)));
add('hsl-rehab-1', 'Rehabteam Norr och Centrum', 'hsl', 'norr', 'Rehabteam', { Arbetsterapeut: 13, Fysioterapeut: 11, Rehabassistent: 6 }, shift(21, 0, 0), shift(2, 0, 0));
add('hsl-rehab-2', 'Rehabteam Söder och ytterområden', 'hsl', 'soder', 'Rehabteam', { Arbetsterapeut: 12, Fysioterapeut: 12, Rehabassistent: 6 }, shift(22, 0, 0), shift(1, 0, 0));

add('central-chefer', 'Enhetschefer', 'ledning', 'kommun', 'Ledning', { Enhetschef: 38 }, shift(30, 0, 0), shift(0, 0, 0));
add('central-verksamhetschefer', 'Verksamhetschefer', 'ledning', 'kommun', 'Ledning', { Verksamhetschef: 6 }, shift(5, 0, 0), shift(0, 0, 0));
add('central-myndighet', 'Bistånd och LSS', 'ledning', 'kommun', 'Myndighetsutövning', { Handläggare: 22 }, shift(18, 0, 0), shift(0, 0, 0));
add('central-planering', 'Central bemanningsenhet', 'bemanning', 'kommun', 'Bemanningsledning',
  { Bemanningsplanerare: 12, Bemanningssamordnare: 3, Bemanningschef: 1 }, shift(9, 2, 1), shift(2, 1, 1));
add('central-stab', 'HR, kvalitet och system', 'ledning', 'kommun', 'Stab', { Stabsmedarbetare: 8 }, shift(1, 0, 0), shift(0, 0, 0));

add('pool-fast', 'Fast anställd bemanningspool', 'bemanning', 'kommun', 'Bemanningspool',
  { Undersköterska: 50, Vårdbiträde: 20, Stödassistent: 25, 'Personlig assistent': 10, Sjuksköterska: 10, Servicemedarbetare: 5 }, shift(40, 20, 7), shift(32, 20, 7), undefined, 'fixed');
add('pool-tim', 'Timavlönade vikarier', 'bemanning', 'kommun', 'Timvikarier',
  { Undersköterska: 100, Vårdbiträde: 60, Stödassistent: 50, 'Personlig assistent': 25, Sjuksköterska: 5, Servicemedarbetare: 10 }, shift(20, 12, 3), shift(16, 12, 3), undefined, 'hourly');
add('pool-pension', 'Pensionärer som tar pass', 'bemanning', 'kommun', 'Seniorvikarier',
  { Undersköterska: 30, Vårdbiträde: 15, Stödassistent: 15, 'Personlig assistent': 10, Sjuksköterska: 5, Servicemedarbetare: 5 }, shift(5, 3, 0), shift(4, 2, 0), undefined, 'retired');

export const CARE_UNITS = units;
export const CARE_UNIT_BY_ID = new Map(CARE_UNITS.map(unit => [unit.id, unit]));
export const careUnitHeadcount = (unit: CareUnit) => Object.values(unit.roles).reduce((sum, count) => sum + count, 0);

const firstNames = [
  'Anna', 'Erik', 'Maria', 'Johan', 'Sara', 'Lena', 'Karin', 'Mikael', 'Emma', 'Sofia',
  'Anders', 'Peter', 'Elin', 'Linda', 'Daniel', 'Camilla', 'Eva', 'Jonas', 'Helena', 'Marcus',
  'Malin', 'Andreas', 'Therese', 'Fredrik', 'Hanna', 'Susanne', 'Martin', 'Jenny', 'Stefan', 'Cecilia',
  'Linn', 'Johanna', 'Robin', 'Moa', 'Anton', 'Josefin', 'Filip', 'Ebba', 'David', 'Clara',
  'Agnes', 'Isak', 'Olivia', 'August', 'Tuva', 'Emil', 'Lovisa', 'Adam', 'Maja', 'William',
  'Ahmed', 'Fatima', 'Ali', 'Nadia', 'Omar', 'Yusuf', 'Samir', 'Amina', 'Leila', 'Rania',
  'Amir', 'Nour', 'Yasmin', 'Mariam', 'Hussein', 'Hamza', 'Khadija', 'Bilal', 'Hassan', 'Farah',
  'Shirin', 'Parisa', 'Arash', 'Reza', 'Zainab', 'Habiba', 'Ayan', 'Abdi', 'Karim', 'Amela',
  'Emir', 'Milan', 'Jasmina', 'Nikola', 'Ewa', 'Katarzyna', 'Minh', 'Linh',
];
const lastNames = [
  'Andersson', 'Johansson', 'Karlsson', 'Nilsson', 'Eriksson', 'Larsson', 'Olsson', 'Persson',
  'Svensson', 'Gustafsson', 'Pettersson', 'Jonsson', 'Jansson', 'Hansson', 'Bengtsson', 'Lindberg',
  'Lindström', 'Berg', 'Bergström', 'Axelsson', 'Sandberg', 'Holm', 'Dahl', 'Sjöberg',
  'Lund', 'Ek', 'Söderström', 'Wallin', 'Björk', 'Fransson', 'Nordström', 'Lundqvist',
  'Hedlund', 'Ekholm', 'Nyström', 'Olofsson', 'Åberg', 'Östlund', 'Falk', 'Rosenberg',
  'Blom', 'Holmgren', 'Berglund', 'Håkansson', 'Eklund', 'Norberg', 'Wikström', 'Björklund',
  'Stenlund', 'Hagström', 'Sjögren', 'Lindqvist', 'Hjort', 'Lindgren', 'Forsberg', 'Ström',
  'Rahman', 'Hassan', 'Mohamed', 'Hussein', 'Ali', 'Ahmed', 'Osman', 'Abdi',
  'Yusuf', 'Khan', 'Iqbal', 'Said', 'Karim', 'Aziz', 'Haddad', 'Saleh',
  'Mansour', 'Darwish', 'Ismail', 'Jafari', 'Hosseini', 'Ahmadi', 'Khalil', 'Demir',
  'Yilmaz', 'Öztürk', 'Kaya', 'Aydin', 'Jovanović', 'Petrović', 'Kovačević', 'Hadžić',
  'Nowak', 'Kowalski', 'Virtanen', 'Korhonen', 'Laine', 'Nieminen', 'Nguyen', 'Tran',
  'Pham', 'Zhang', 'Chen', 'Singh', 'Patel', 'Fernández', 'García', 'Silva',
];
let personIndex = 0;
export const CARE_PEOPLE: CarePerson[] = CARE_UNITS.flatMap(unit => Object.entries(unit.roles).flatMap(([role, count]) =>
  Array.from({ length: count }, () => {
    const index = personIndex++;
    const firstNameIndex = (index * 31) % firstNames.length;
    const lastNameIndex = (Math.floor(index / firstNames.length) + firstNameIndex * 17) % lastNames.length;
    return {
      id: `care-${String(index + 1).padStart(4, '0')}`,
      name: `${firstNames[firstNameIndex]} ${lastNames[lastNameIndex]}`,
      role,
      unitId: unit.id,
      poolKind: unit.poolKind,
      preferredRegion: unit.region === 'kommun' ? CARE_REGIONS[index % 5].id : unit.region,
      available: Boolean(unit.poolKind) || index % 8 === 0,
    };
  }),
));

export const CARE_PERSONAS: CarePersona[] = [
  { id: 'central-bemanning', name: 'Alexandra Berg', title: 'Bemanningsplanerare', scopeLabel: 'Hela omsorgsförvaltningen', permissions: ['assess', 'staff', 'manage'] },
  { id: 'bemanningschef', name: 'Samir Lindgren', title: 'Chef central bemanning', scopeLabel: 'Hela omsorgsförvaltningen', permissions: ['assess', 'staff', 'manage'] },
  { id: 'aldrechef', name: 'Karin Sjöberg', title: 'Verksamhetschef äldreomsorg', scopeLabel: 'Särskilt boende och hemtjänst', services: ['boende', 'hemtjanst'], permissions: ['assess', 'manage'] },
  { id: 'hemtjanst-ytter', name: 'Helena Lund', title: 'Områdeschef hemtjänst', scopeLabel: 'Västra och östra ytterområdet', services: ['hemtjanst'], regions: ['ytter-vast', 'ytter-ost'], permissions: ['assess', 'manage'] },
  { id: 'ytterchef', name: 'Daniel Ek', title: 'Områdeschef ytterområden', scopeLabel: 'Västra och östra ytterområdet, alla verksamheter', regions: ['ytter-vast', 'ytter-ost'], permissions: ['assess', 'manage'] },
  { id: 'lss-chef', name: 'Marcus Ali', title: 'Verksamhetschef funktionsstöd', scopeLabel: 'Alla LSS-enheter', services: ['lss'], permissions: ['assess', 'manage'] },
  { id: 'lss-samordnare', name: 'Maja Holm', title: 'Bemanningssamordnare LSS', scopeLabel: 'Alla LSS-enheter', services: ['lss'], permissions: ['assess', 'staff'] },
  { id: 'enhetschef-tall', name: 'Eva Sandberg', title: 'Enhetschef Tallgården', scopeLabel: 'Tallgården', unitIds: ['boende-aldre-1'], permissions: ['assess', 'manage'] },
  { id: 'samordnare-tall', name: 'Nadia Persson', title: 'Samordnare Tallgården', scopeLabel: 'Tallgården', unitIds: ['boende-aldre-1'], permissions: ['assess'] },
  { id: 'samordnare-hemtjanst', name: 'Elin Dahl', title: 'Samordnare hemtjänst', scopeLabel: 'Hemtjänst Östra ytterområdet 1', unitIds: ['hemtjanst-12'], permissions: ['assess'] },
  { id: 'samordnare-lss', name: 'Sara Lindberg', title: 'Samordnare LSS', scopeLabel: 'Gruppbostad Östra ytterområdet 15', unitIds: ['lss-grupp-15'], permissions: ['assess'] },
  { id: 'hsl-chef', name: 'Johan Lindström', title: 'Verksamhetschef kommunal HSL', scopeLabel: 'Sjuksköterske- och rehabteam', services: ['hsl'], permissions: ['assess', 'manage'] },
  { id: 'hsl-samordnare', name: 'Maria Holm', title: 'Samordnare sjuksköterskor', scopeLabel: 'Sjukskötersketeam Norr', unitIds: ['hsl-sjukskoterska-2'], permissions: ['assess'] },
];

export const DEFAULT_CARE_PERSONA_ID = 'central-bemanning';
export function canSeeCareUnit(persona: CarePersona, unit: CareUnit) {
  return (!persona.services || persona.services.includes(unit.service))
    && (!persona.regions || persona.regions.includes(unit.region))
    && (!persona.unitIds || persona.unitIds.includes(unit.id));
}

export function careToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function createInitialCareNeeds(): CareNeed[] {
  const roles = ['Undersköterska', 'Vårdbiträde', 'Stödassistent', 'Sjuksköterska', 'Personlig assistent', 'Boendestödjare'];
  const directUnits = CARE_UNITS.filter(unit => !['ledning', 'bemanning'].includes(unit.service));
  return directUnits.filter((_, index) => index % 5 === 0).slice(0, 18).map((unit, index) => ({
    id: `behov-${index + 1}`,
    unitId: unit.id,
    role: roles.find(role => unit.roles[role]) ?? Object.keys(unit.roles)[0],
    shift: (['day', 'evening', 'night'] as CareShift[])[index % 3],
    date: careToday(),
    status: 'submitted',
  }));
}
