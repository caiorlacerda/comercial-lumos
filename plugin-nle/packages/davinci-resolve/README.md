# DaVinci Resolve — Fase 2

Este pacote ainda não tem código. Na fase 2 ele vira o adaptador **Electron Workflow Integration** do DaVinci Resolve Studio.

O painel, o cliente da API, o timecode, as cores dos marcadores e o modo demonstração ficam em `@lulu/core`. O adaptador do Resolve só precisa implementar `NleBridge`:

- `getActiveSequence()`
- `seekToMs(timecodeMs, offsetMs)`
- `syncMarkers(comments, offsetMs)`
- `onSequenceChange()` opcional

O Premiere já faz isso em `packages/premiere-cep`. O Resolve reaproveita o mesmo `LuluApp`.
