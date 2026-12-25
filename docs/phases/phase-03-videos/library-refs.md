---
libs:
  "bullmq":
    version: "^6.9.2"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-26T00:26:47+01:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-26T00:26:47+01:00"
  "@aws-sdk/client-s3":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-26T00:26:47+01:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-26T00:26:47+01:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-26T00:26:01+01:00"
---

# phase-03-videos — Library References

Trechos das bibliotecas decididas nesta fase, consultados via Context7. Versões verificadas no npm em 2026-12-26. Atualizar quando a TD de origem mudar.

### bullmq

**Origem:** `/taskforcesh/bullmq`. Atende `phase-03-videos/TD-01`, `TD-03`, `TD-12` e `TD-13`.

**Publicar com retry e ID fixo (TD-12, TD-13).** `attempts` é o total de tentativas, contando a primeira. Adicionar um job com `jobId` que ainda existe na fila é ignorado. Evitar `:` e IDs só com dígitos.

```typescript
await queue.add('process-video', { videoId }, {
  jobId: videoId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
});
```

**Consequência para a TD-13:** um job terminado e ainda guardado impede publicar de novo com o mesmo `jobId`. A regra de job esgotado precisa que o job com falha continue consultável.

**Erro permanente (TD-12).** Lançar `UnrecoverableError` faz o job falhar sem novas tentativas.

```typescript
import { UnrecoverableError } from 'bullmq';
throw new UnrecoverableError('invalid_media');
```

**Worker morto.** Padrões: `concurrency: 1`, `lockDuration: 30000`, `stalledInterval: 30000`, `maxStalledCount: 1`. O job travado volta à fila uma vez; na segunda, falha com "job stalled more than allowable limit". Concorrência 1 não impede reentrega, então o processamento precisa ser idempotente.

**Tarefas periódicas (TD-03, TD-13).** `upsertJobScheduler` cria ou atualiza o agendamento pelo ID, sem duplicar. Exige um worker ativo na fila. A primeira execução é imediata quando o agendamento é novo.

```typescript
await maintenanceQueue.upsertJobScheduler(
  'reconcile-videos',
  { every: 5 * 60_000 },
  { name: 'reconcile-videos' },
);
```

### @nestjs/bullmq

**Origem:** `/nestjs/docs.nestjs.com`. Atende `phase-03-videos/TD-01` e `TD-06`.

**Versão:** fixar a linha 11. A 11.0.5 aceita NestJS 10 e 11 e BullMQ 3 a 6. A linha 12 é ESM e quebra no Jest atual. A documentação consultada já mostra exemplos do NestJS 12: os imports com `.js` e pacotes como `@nestjs/outbox` e `@nestjs/locks` não se aplicam a este projeto.

```typescript
BullModule.forRootAsync({
  imports: [ConfigModule],
  inject: [redisConfig.KEY],
  useFactory: (redis: ConfigType<typeof redisConfig>) => ({
    connection: { host: redis.host, port: redis.port },
  }),
});

@Processor('videos', { concurrency: 1 })
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {}

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {}
}
```

O exemplo de conexão adapta a documentação à convenção `registerAs` herdada da Fase 01. Registrar os processadores só no módulo do worker, para a API apenas publicar.

### @aws-sdk/client-s3

**Origem:** `/aws/aws-sdk-js-v3`. Atende `phase-03-videos/TD-02`, `TD-03`, `TD-04` e `TD-05`. Requer Node 20 ou mais novo.

**Cliente para storage compatível (TD-05).** `forcePathStyle: true` põe o bucket no caminho da URL. As credenciais vêm da configuração. Criar um cliente com o endpoint interno e outro com o público, usado só para assinar.

```typescript
new S3Client({
  endpoint,
  region,
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  credentials,
});
```

**Checksum (TD-02).** O padrão é `WHEN_SUPPORTED`, que calcula CRC32. Com `WHEN_REQUIRED`, o `UploadPart` não recebe checksum automático.

**Multipart (TD-02, TD-03).** `CreateMultipartUploadCommand` devolve o `UploadId`; `CompleteMultipartUploadCommand` recebe `MultipartUpload.Parts` com `PartNumber` e `ETag`; `AbortMultipartUploadCommand` libera as partes. Para consultar partes recebidas, usar `paginateListParts`, que percorre todas as páginas.

```typescript
for await (const page of paginateListParts({ client }, { Bucket, Key, UploadId })) {
  parts.push(...(page.Parts ?? []));
}
```

### @aws-sdk/s3-request-presigner

**Origem:** `/aws/aws-sdk-js-v3`. Atende `phase-03-videos/TD-02`, `TD-05`, `TD-07` e `TD-09`. Manter na mesma versão do `@aws-sdk/client-s3`.

`expiresIn` é em segundos: padrão de 900, máximo de 604800 (7 dias).

```typescript
const partUrl = await getSignedUrl(
  publicClient,
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
  { expiresIn: 3600 },
);
```

Para download, usar `GetObjectCommand` com `ResponseContentDisposition`. Validades decididas: 1 hora para partes, download e thumbnail; 6 horas para streaming.
