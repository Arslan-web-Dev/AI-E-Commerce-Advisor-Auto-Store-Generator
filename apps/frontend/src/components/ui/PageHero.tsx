import Image from "next/image";
import React from "react";

type PageHeroProps = {
  eyebrow?: string;
  title: string;
  description?: string;
  imageSrc: string;
  imageAlt: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  minHeight?: string;
};

export default function PageHero({
  eyebrow,
  title,
  description,
  imageSrc,
  imageAlt,
  actions,
  children,
  minHeight = "min-h-[160px]",
}: PageHeroProps) {
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-border bg-surface-low ${minHeight}`}>
      <Image src={imageSrc} alt={imageAlt} fill sizes="100vw" className="object-cover opacity-30" priority={false} />
      <div className="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/35" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_20%,color-mix(in_srgb,var(--primary)_14%,transparent),transparent_35%)]" />
      <div className="relative p-6 md:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="max-w-3xl">
          {eyebrow ? <p className="text-[11px] uppercase tracking-widest text-primary font-semibold">{eyebrow}</p> : null}
          <h1 className="text-[28px] md:text-[36px] font-bold text-foreground tracking-tight mt-2">{title}</h1>
          {description ? <p className="text-[14px] text-muted-foreground mt-2 leading-relaxed">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-3 flex-wrap">{actions}</div> : null}
      </div>
      {children ? <div className="relative px-6 md:px-8 pb-6">{children}</div> : null}
    </div>
  );
}
