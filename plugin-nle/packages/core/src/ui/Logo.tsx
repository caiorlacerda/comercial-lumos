import type { ThemeName } from "./theme";

/**
 * Marca oficial da Lumos (a mesma do menu do app: public/logo/Logo-Branco-Alpha.svg no escuro e
 * Logo-Preto-Alpha.svg no claro), embutida para o painel não buscar arquivo nenhum.
 * Os ids do gradiente e do recorte são exclusivos para não colidirem se houver mais de uma logo na tela.
 */
export function Logo({ size = 28, theme = "dark" }: { size?: number; theme?: ThemeName }) {
  const light = theme === "light";
  const id = light ? "lulu-logo-claro" : "lulu-logo-escuro";
  return (
    <svg className="lulu-logo" width={size} height={size} viewBox="0 0 175.76 175.76" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={`${id}-recorte`}>
          <rect width="175.76" height="175.76" rx="28.46" ry="28.46" />
        </clipPath>
        <linearGradient id={`${id}-degrade`} x1="-153.39" y1="130.5" x2="166.77" y2="130.5" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={light ? "#ffd900" : "#fff"} stopOpacity="0" />
          <stop offset="1" stopColor={light ? "#ffd900" : "#fff"} stopOpacity=".9" />
        </linearGradient>
      </defs>
      <rect width="175.76" height="175.76" rx="28.46" ry="28.46" fill={light ? "#161616" : "#efc700"} />
      <g clipPath={`url(#${id}-recorte)`}>
        <path
          fill={`url(#${id}-degrade)`}
          d="M166.77,6.2l-36.48,205.19c-5.09,28.6-32.4,47.67-61,42.58l-222.68-39.59"
        />
      </g>
    </svg>
  );
}
