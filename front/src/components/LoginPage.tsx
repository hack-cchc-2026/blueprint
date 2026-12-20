import { useState, useLayoutEffect, useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Factory,
  HardHat,
  LockKeyhole,
  Mail,
  Pencil,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { gsap } from 'gsap';
import { z } from 'zod';
import { api, ApiError, setTokens, type AuthUser } from '../lib/api';
import { Brand } from '../industrial/Navigation';
import { StartupScreen } from '../industrial/StartupScreen';
import { OnboardingDrawing } from '../industrial/OnboardingDrawing';
import '../industrial/onboarding.css';

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Constructora Andes · Administrador',
    email: 'admin@andes.cl',
    desc: 'Ve todas las obras, planificación, equipo y permisos',
  },
  {
    label: 'Constructora Andes · Jefe de Obra',
    email: 'jefe@andes.cl',
    desc: 'Acceso solo a Conjunto Cordillera',
  },
  {
    label: 'Constructora Litoral · Administrador',
    email: 'admin@litoral.cl',
    desc: 'Otra constructora aislada (Obra Puerto)',
  },
];

const DEMO_PASSWORD = 'Destraba2026!';
type Step = 'login' | 'company' | 'account' | 'ready';
const initial = {
  companyName: '',
  initialProjectName: '',
  fullName: '',
  email: '',
  password: '',
  loginEmail: '',
  loginPassword: '',
};
type FieldId = keyof typeof initial | 'companySlug';
type Errors = Partial<Record<FieldId | 'form', string>>;

interface FieldState {
  values: Record<FieldId, string>;
  update: (id: FieldId, value: string) => void;
  errors: Errors;
}

function identifier(name: string) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-|-$/g, '');
}

function Field({
  id,
  label,
  icon: Icon,
  type = 'text',
  placeholder,
  optional,
  values,
  update,
  errors,
  maxLength,
  autoComplete = 'off',
  hint,
}: FieldState & {
  id: FieldId;
  label: string;
  icon: LucideIcon;
  type?: 'text' | 'password' | 'email';
  placeholder: string;
  optional?: boolean;
  maxLength?: number;
  autoComplete?: string;
  hint?: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  const error = errors[id];
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {optional && <small>Opcional</small>}
      </label>
      <div className="entry" data-error={!!error}>
        <Icon size={19} aria-hidden />
        <input
          type={type === 'password' && visible ? 'text' : type}
          autoComplete={autoComplete}
          maxLength={maxLength}
          autoCapitalize={type === 'text' && id !== 'companySlug' ? 'words' : 'none'}
          id={id}
          name={id}
          placeholder={placeholder}
          value={values[id]}
          onChange={(e) => update(id, e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error || hint ? id + '-help' : undefined}
          required={!optional}
        />
        {type === 'password' && (
          <button
            type="button"
            aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
        )}
      </div>
      {error ? (
        <div className="error" role="alert" id={id + '-help'}>
          {error}
        </div>
      ) : (
        hint && (
          <div className="hint" id={id + '-help'}>
            {hint}
          </div>
        )
      )}
    </div>
  );
}

function CompanyFields({
  field,
  editing,
  toggleSlug,
}: {
  field: FieldState;
  editing: boolean;
  toggleSlug: (editable: boolean) => void;
}) {
  return (
    <>
      <Field
        {...field}
        id="companyName"
        autoComplete="organization"
        label="Nombre de la constructora"
        icon={Building2}
        maxLength={120}
        placeholder="Ej. Constructora Pacífico"
      />
      {editing ? (
        <div className="editor">
          <Field
            {...field}
            id="companySlug"
            label="Identificador"
            maxLength={40}
            icon={Factory}
            placeholder="constructora-pacifico"
          />
          <button
            type="button"
            onClick={() => {
              toggleSlug(false);
              document.getElementById('companyName')?.focus();
            }}
          >
            Volver al automático
          </button>
        </div>
      ) : (
        <button
          className="code"
          type="button"
          aria-label="Editar identificador"
          onClick={() => {
            toggleSlug(true);
            requestAnimationFrame(() => document.getElementById('companySlug')?.focus());
          }}
        >
          Identificador <strong>{field.values.companySlug || 'automático'}</strong>
          <Pencil />
        </button>
      )}
      <Field
        {...field}
        id="initialProjectName"
        maxLength={120}
        label="Primera obra"
        optional
        icon={HardHat}
        placeholder="Ej. Edificio Costanera"
        hint="Si lo dejas vacío, se llamará «Obra Principal»."
      />
    </>
  );
}

function Credentials({ field, login }: { field: FieldState; login: boolean }) {
  return (
    <>
      {!login && (
        <Field
          {...field}
          id="fullName"
          label="Nombre completo"
          maxLength={100}
          icon={UserRound}
          autoComplete="name"
          placeholder="Ej. Ana Morales"
        />
      )}
      <Field
        {...field}
        id={login ? 'loginEmail' : 'email'}
        label="Correo electrónico"
        icon={Mail}
        type="email"
        autoComplete="username"
        placeholder="nombre@empresa.cl"
      />
      <Field
        {...field}
        id={login ? 'loginPassword' : 'password'}
        label="Contraseña"
        icon={LockKeyhole}
        type="password"
        autoComplete={login ? 'current-password' : 'new-password'}
        placeholder={login ? 'Tu contraseña' : 'Mínimo 8 caracteres'}
        hint={!login && <>{field.values.password.length >= 8 && <Check />}Usa al menos 8 caracteres.</>}
      />
    </>
  );
}

function DemoAccounts({ select }: { select: (email: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="roles">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <ShieldCheck />
        Cuentas de prueba
        <ChevronDown />
      </button>
      {open &&
        DEMO_ACCOUNTS.map((acc) => (
          <button
            className="role"
            key={acc.email}
            onClick={() => {
              select(acc.email);
              setOpen(false);
            }}
          >
            <span>
              {acc.label}
              <small>
                {acc.email} · {acc.desc}
              </small>
            </span>
          </button>
        ))}
    </div>
  );
}

function RegistrationSummary({
  user,
  project,
  enter,
}: {
  user: AuthUser;
  project: string;
  enter: () => void;
}) {
  return (
    <>
      <div className="success">
        <Check />
        Registro completado
      </div>
      <h1 tabIndex={-1}>Tu obra está lista</h1>
      <p>
        Ya puedes empezar a trabajar en <strong>{project}</strong>.
      </p>
      <div className="summary">
        <div>
          <Building2 />
          <div>
            <small>Constructora</small>
            <strong>{user.tenant.name}</strong>
          </div>
        </div>
        <div>
          <HardHat />
          <div>
            <small>Primera obra</small>
            <strong>{project}</strong>
          </div>
        </div>
        <div>
          <UserRound />
          <div>
            <small>Cuenta administradora</small>
            <strong>{user.fullName}</strong>
          </div>
        </div>
      </div>
      <button className="primary" onClick={enter}>
        Ver mi obra
        <ArrowRight />
      </button>
    </>
  );
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('login');
  const [data, setData] = useState(initial);
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [demo, setDemo] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<AuthUser>();
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(step);
  const login = step === 'login';
  const companyStep = step === 'company';
  const companySlug = customSlug ?? identifier(data.companyName);
  const project = data.initialProjectName.trim() || 'Obra Principal';
  const company = created?.tenant.name || data.companyName.trim() || 'Tu constructora';

  useEffect(() => {
    let active = true;
    api
      .health()
      .then((info) => {
        if (!active) return;
        if (info.demo)
          setData((prev) => ({ ...prev, loginEmail: DEMO_ACCOUNTS[0].email, loginPassword: DEMO_PASSWORD }));
        setDemo(!!info.demo);
      })
      .catch(() => {
        if (active) setDemo(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || previous.current === step) return;
    const back = step === 'login' || (step === 'company' && previous.current === 'account');
    previous.current = step;
    window.scrollTo(0, 0);
    el.querySelector('h1')?.focus({ preventScroll: true });
    const motion = gsap.matchMedia();
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from(el, {
        opacity: 0,
        x: back ? -12 : 12,
        duration: 0.27,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    });
    return () => {
      motion.revert();
    };
  }, [step]);

  function move(to: Step) {
    if (to === 'login' && data.email.trim()) {
      setData((prev) => ({ ...prev, loginEmail: prev.email.trim(), loginPassword: '' }));
    }
    setErrors({});
    setStep(to);
  }
  function update(id: FieldId, value: string) {
    if (id === 'companySlug') setCustomSlug(value.toLowerCase());
    else setData((prev) => ({ ...prev, [id]: value }));
    setErrors((prev) => ({
      ...prev,
      form: undefined,
      [id]: undefined,
      ...(id === 'companyName' && customSlug === null ? { companySlug: undefined } : {}),
    }));
  }
  const field = { values: { ...data, companySlug }, update, errors };
  function showErrors(next: Errors) {
    setErrors(next);
    if (next.companySlug) {
      setEditing(true);
      setStep('company');
    }
    requestAnimationFrame(() =>
      panel.current?.querySelector<HTMLInputElement>('input[aria-invalid=true]')?.focus(),
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || created) return;
    const invalid: Errors = {};
    if (companyStep) {
      if (data.companyName.trim().length < 2) invalid.companyName = 'Escribe al menos 2 caracteres.';
      if ((!invalid.companyName || editing) && !/^[a-z0-9-]{2,40}$/.test(companySlug))
        invalid.companySlug = 'Usa entre 2 y 40 letras minúsculas, números o guiones.';
      if (data.initialProjectName.trim().length === 1)
        invalid.initialProjectName = 'Escribe al menos 2 caracteres o déjalo en blanco.';
      if (Object.keys(invalid).length) return showErrors(invalid);
      return move('account');
    }
    const emailId = login ? 'loginEmail' : 'email';
    const passwordId = login ? 'loginPassword' : 'password';
    const email = data[emailId].trim();
    const password = data[passwordId];
    if (!login && data.fullName.trim().length < 2) invalid.fullName = 'Escribe tu nombre y apellido.';
    if (!z.string().email().safeParse(email).success)
      invalid[emailId] = 'Escribe un correo válido, como ana@ejemplo.cl.';
    const minimum = login ? 6 : 8;
    if (password.length < minimum)
      invalid[passwordId] = 'Tu contraseña debe tener al menos ' + minimum + ' caracteres.';
    if (Object.keys(invalid).length) return showErrors(invalid);
    setBusy(true);
    setErrors({});
    try {
      const result = login
        ? await api.login(email, password)
        : await api.registerTenant({
            companyName: data.companyName.trim(),
            companySlug,
            initialProjectName: data.initialProjectName.trim() || undefined,
            fullName: data.fullName.trim(),
            email,
            password,
          });
      // Persist before the confirmation step so a reload restores the signed-in workspace.
      setTokens(result.accessToken, result.refreshToken);
      if (login) {
        onSuccess(result.user);
        return;
      }
      setData({ ...initial, initialProjectName: data.initialProjectName });
      setCreated(result.user);
      move('ready');
    } catch (err) {
      if (!login && err instanceof ApiError && err.status === 409) {
        if (err.message.includes('identificador') && !err.message.includes('correo'))
          return showErrors({ companySlug: err.message + ' Elige otro.' });
        if (err.message.includes('correo') && !err.message.includes('identificador'))
          return showErrors({ email: err.message + ' Puedes iniciar sesión.' });
      }
      setErrors({
        form:
          err instanceof ApiError
            ? err.message
            : 'No pudimos completar la solicitud. Revisa tu conexión y vuelve a intentarlo.',
      });
    } finally {
      setBusy(false);
    }
  }

  const submitLabel = login ? 'Entrar a mi constructora' : companyStep ? 'Continuar' : 'Crear constructora';
  const pendingLabel = login ? 'Ingresando…' : 'Creando constructora…';

  if (demo === undefined) return <StartupScreen />;
  return (
    <div className="dx-auth">
      <header>
        <Brand />
        {demo && <span className="demoTag">Demo</span>}
      </header>
      <main className={step}>
        <div className="art" aria-hidden="true">
          <div className="paper" />
          <span className="cross a" />
          <span className="cross b" />
          <span className="cross c" />
          <span className="cross d" />
          <OnboardingDrawing phase={companyStep ? 0 : step === 'account' ? 1 : 2} />
          {!login && (
            <div className="stamp">
              <div>
                <span>Constructora</span>
                <strong>{company}</strong>
              </div>
              <div>
                <span>Obra</span>
                <strong>{project}</strong>
              </div>
              <div>
                <span>Código</span>
                <strong>OBRA-01</strong>
              </div>
            </div>
          )}
        </div>
        <section>
          <div className="auth-panel" ref={panel}>
            {created ? (
              <RegistrationSummary
                user={created}
                project={project}
                enter={() => {
                  navigate('/', { replace: true });
                  onSuccess(created);
                }}
              />
            ) : (
              <>
                {!login && (
                  <nav aria-label="Progreso del registro">
                    <button
                      disabled={companyStep || busy}
                      aria-current={companyStep ? 'step' : undefined}
                      onClick={() => move('company')}
                      className={companyStep ? 'current' : 'done'}
                    >
                      <b>{companyStep ? 1 : <Check />}</b>Constructora
                    </button>
                    <div className="track" />
                    <span
                      className={companyStep ? '' : 'current'}
                      aria-current={companyStep ? undefined : 'step'}
                    >
                      <b>2</b>Tu cuenta
                    </span>
                  </nav>
                )}
                <form noValidate onSubmit={submit} key={step} aria-busy={busy}>
                  <h1 tabIndex={-1}>
                    {companyStep ? 'Crea tu constructora' : login ? 'Inicia sesión' : 'Crea tu cuenta'}
                  </h1>
                  <p>
                    {companyStep ? (
                      'Gestiona tus obras y tu equipo.'
                    ) : login ? (
                      'Accede a las obras de tu constructora.'
                    ) : (
                      <>
                        Administrarás <strong>{company}</strong> desde esta cuenta.
                      </>
                    )}
                  </p>
                  <fieldset disabled={busy}>
                    {companyStep ? (
                      <CompanyFields
                        field={field}
                        editing={editing}
                        toggleSlug={(editable) => {
                          setEditing(editable);
                          if (!editable) {
                            setCustomSlug(null);
                            setErrors((prev) => ({ ...prev, companySlug: undefined }));
                          }
                        }}
                      />
                    ) : (
                      <Credentials field={field} login={login} />
                    )}
                    {errors.form && (
                      <div className="error" role="alert">
                        {errors.form}
                      </div>
                    )}
                    <div className="actions">
                      {step === 'account' && (
                        <button
                          type="button"
                          aria-label="Volver a constructora"
                          className="back"
                          onClick={() => move('company')}
                        >
                          <ArrowLeft />
                        </button>
                      )}
                      <button className="primary" type="submit">
                        {busy ? pendingLabel : submitLabel}
                        <ArrowRight />
                      </button>
                    </div>
                  </fieldset>
                </form>
                <div className="switch">
                  {login ? '¿Eres nuevo en dextraba?' : '¿Ya tienes cuenta?'}{' '}
                  <button type="button" disabled={busy} onClick={() => move(login ? 'company' : 'login')}>
                    {login ? 'Crear constructora' : 'Iniciar sesión'}
                  </button>
                  {login && (
                    <div>
                      <button type="button" disabled={busy} onClick={() => navigate('/backoffice/onboarding')}>
                        Backoffice Onboarding SaaS
                      </button>
                    </div>
                  )}
                </div>
                {demo && login && !busy && (
                  <DemoAccounts
                    select={(email) => {
                      setData({ ...data, loginEmail: email, loginPassword: DEMO_PASSWORD });
                      setErrors({});
                      panel.current?.querySelector<HTMLButtonElement>('button[type=submit]')?.focus();
                    }}
                  />
                )}
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
