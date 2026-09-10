"use client";

import { Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState, ErrorState, LoadingRows } from "@/components/common";
import { NumberField } from "@/components/form";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import { settingValue } from "@/lib/derive";
import { K, revalidate, useSettings, useStages, useTags } from "@/lib/hooks";

export default function SettingsPage() {
  const settings = useSettings();
  const stages = useStages();
  const tags = useTags();

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Réglages"
        subtitle="Étapes du pipeline, étiquettes et paramètres du tableau de bord."
      />

      <div className="max-w-3xl space-y-8 px-8 py-6">
        {settings.error ? <ErrorState error={settings.error} /> : null}

        <RelanceCard settings={settings.data} loading={settings.isLoading} />

        <Card size="sm">
          <CardHeader>
            <CardTitle>Étapes du pipeline</CardTitle>
            <CardDescription>
              L&apos;ordre d&apos;affichage suit la position. Les indicateurs «
              gagné » et « perdu » servent au calcul du pipeline — ne vous fiez
              pas au nom de l&apos;étape.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {stages.isLoading ? (
              <LoadingRows rows={4} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Nom</TableHead>
                    <TableHead className="w-24">Position</TableHead>
                    <TableHead className="w-20">Gagné</TableHead>
                    <TableHead className="w-20">Perdu</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...(stages.data ?? [])]
                    .sort((a, b) => a.position - b.position)
                    .map((stage) => (
                      <TableRow key={stage.id}>
                        <TableCell className="font-medium">
                          {stage.name}
                        </TableCell>
                        <TableCell className="tnum font-mono text-[12px] text-muted-foreground">
                          {stage.position}
                        </TableCell>
                        <TableCell className="font-mono text-[11px] tracking-[0.08em] uppercase">
                          {stage.is_won === 1 ? (
                            <span className="text-success">Oui</span>
                          ) : (
                            <span className="text-subtle">—</span>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-[11px] tracking-[0.08em] uppercase">
                          {stage.is_lost === 1 ? (
                            <span className="text-destructive">Oui</span>
                          ) : (
                            <span className="text-subtle">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <TagsCard tags={tags.data} loading={tags.isLoading} />
      </div>
    </>
  );
}

function RelanceCard({
  settings,
  loading,
}: {
  settings: { id: number; key: string; value: string }[] | undefined;
  loading: boolean;
}) {
  const existing = settings?.find((s) => s.key === "relance_threshold_days");
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const current = Number(
    settingValue(settings, "relance_threshold_days", "30"),
  );
  const value = days ?? current;

  const save = async () => {
    setBusy(true);
    try {
      if (existing) {
        await api.settings.update(existing.id, {
          key: existing.key,
          value: String(value),
        });
      } else {
        await api.settings.create({
          key: "relance_threshold_days",
          value: String(value),
        });
      }
      await revalidate(K.settings);
      toast.success("Seuil de relance enregistré");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Seuil de relance</CardTitle>
        <CardDescription>
          Un client sans activité depuis ce nombre de jours apparaît dans «
          Clients à relancer » sur le tableau de bord.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <LoadingRows rows={1} />
        ) : (
          <div className="flex items-end gap-3">
            <NumberField
              label="Jours"
              value={value}
              onChange={setDays}
              className="w-32"
            />
            <Button onClick={save} disabled={busy}>
              <Save />
              Enregistrer
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TagsCard({
  tags,
  loading,
}: {
  tags: { id: number; name: string }[] | undefined;
  loading: boolean;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.tags.create({ name: name.trim() });
      await revalidate(K.tags);
      setName("");
      toast.success("Étiquette ajoutée");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    setBusy(true);
    try {
      await api.tags.remove(id);
      await revalidate(K.tags);
      toast.success("Étiquette supprimée");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Étiquettes</CardTitle>
        <CardDescription>
          Des mots-clés libres pour regrouper les clients.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-stretch gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
            placeholder="Restauration, Grand compte…"
          />
          <Button onClick={add} disabled={busy || !name.trim()}>
            <Plus />
            Ajouter
          </Button>
        </div>

        {loading ? (
          <LoadingRows rows={2} />
        ) : (tags ?? []).length === 0 ? (
          <EmptyState title="Aucune étiquette" />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {(tags ?? []).map((tag) => (
              // A chip, not a pill: the inset ring and fill ladder of a
              // ghost button, with the label as mono chrome.
              <li
                key={tag.id}
                className="flex items-center gap-2 bg-[var(--fill-1)] py-1.5 pr-1.5 pl-3 font-mono text-[11px] tracking-[0.08em] uppercase shadow-[inset_0_0_0_1px_var(--input)]"
              >
                {tag.name}
                <button
                  type="button"
                  onClick={() => remove(tag.id)}
                  disabled={busy}
                  className="p-1 text-subtle transition-colors duration-200 outline-none hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
                  aria-label={`Supprimer ${tag.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
