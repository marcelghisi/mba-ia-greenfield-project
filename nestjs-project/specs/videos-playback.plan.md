---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.12
target_file: nestjs-project/test/videos-playback.e2e-spec.ts
---

# Playback and download Test Plan

## Application Overview

Autoriza a leitura e redireciona para uma URL temporária do storage. O vídeo nunca passa pela API.

## Test Scenarios

### 1. GET /videos/:publicId/stream

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Vídeos de A gravados direto no banco, um em cada status; o `ready` tem metadados preenchidos e objetos reais no storage. O worker ainda não existe neste passo.

#### 1.1. redirects-and-serves-range

**Covers AC:** #1, #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET stream do vídeo `ready`, sem token e sem seguir o redirecionamento
    - expect: status 302, com `Location` no endpoint público e `Cache-Control: no-store`
    - expect: a assinatura do `Location` vale 21600 segundos
    - expect: o corpo não contém bytes do vídeo
  2. GET no `Location` com `Range: bytes=0-99`
    - expect: status 206 com `Content-Range` e exatamente os 100 primeiros bytes

### 2. GET /videos/:publicId/download

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Vídeos de A gravados direto no banco, um em cada status; o `ready` tem metadados preenchidos e objetos reais no storage. O worker ainda não existe neste passo.

#### 2.1. redirects-to-attachment

**Covers AC:** #2, #4
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. GET download do vídeo `ready`, cujo nome original tem acento e espaço, sem token
    - expect: status 302 com `Cache-Control: no-store`
    - expect: a assinatura do `Location` vale 3600 segundos
    - expect: o corpo não contém bytes do vídeo
  2. GET no `Location`
    - expect: `Content-Disposition` é `attachment`, com o nome original
    - expect: o conteúdo é idêntico ao objeto armazenado

### 3. Acesso das duas rotas

**Setup:** app criada com `AppModule` e a mesma configuração global do `main.ts` (pipes e filtros); banco, MinIO e Redis reais, com os buckets e o prefixo de fila de teste. Em `beforeEach`: tabelas limpas, fila esvaziada e contador de requisições zerado. Usuários A (dono) e B registrados, confirmados e autenticados pela API. Vídeos de A gravados direto no banco, um em cada status; o `ready` tem metadados preenchidos e objetos reais no storage. O worker ainda não existe neste passo.

#### 3.1. hides-unready-video-from-others

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar as duas rotas nos vídeos `draft`, `processing` e `failed`, sem token e como B
    - expect: status 404 e `error: VIDEO_NOT_FOUND` em todos

#### 3.2. returns-conflict-to-owner-when-not-ready

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar as duas rotas nos mesmos vídeos, como A
    - expect: status 409 e `error: VIDEO_NOT_READY` em todos

#### 3.3. rejects-invalid-token

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-12-26T00:03:04Z

**Steps:**
  1. Chamar as duas rotas no vídeo `ready` com token inválido
    - expect: status 401 nas duas
