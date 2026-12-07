/**
 * CAMADA DE COMUNICAÇÃO COM O BACKEND (Apps Script), via fetch().
 */
const API_BASE_URL = "https://script.google.com/macros/s/AKfycbyKc-l7QfCXbAAZrWacm9fI6XzDE6n1KIb_dZj6duWCj0gtaiKFISEGrX5n0W9XaLh_Bw/exec";

function tratarRespostaApi(dados) {
  if (dados && dados.erro) {
    var err = new Error(dados.mensagem || 'Erro desconhecido na API');
    err.erroApi = true;
    throw err;
  }
  return dados;
}

function apiGet(action, params) {
  var url = API_BASE_URL + '?action=' + encodeURIComponent(action);
  if (params) {
    Object.keys(params).forEach(function (chave) {
      url += '&' + encodeURIComponent(chave) + '=' + encodeURIComponent(params[chave]);
    });
  }
  return fetch(url).then(function (resposta) { return resposta.json(); })
    .then(tratarRespostaApi);
}

function apiPost(action, payload) {
  return fetch(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: action, payload: payload })
  }).then(function (resposta) { return resposta.json(); })
    .then(tratarRespostaApi);
}

/**
 * TRAVA DE SEGURANÇA: IMPEDE FECHAMENTO/RECARREGAMENTO ACIDENTAL DA ABA
 */
window.addEventListener('beforeunload', function (e) {
  if (typeof app !== 'undefined' && app.isTreinoAtivo && app.isTreinoAtivo()) {
    e.preventDefault();
    e.returnValue = 'Você tem um treino em andamento. Deseja realmente sair e perder os dados digitados?';
    return e.returnValue;
  }
});

/**
 * MÓDULO DE PERSISTÊNCIA LOCAL (localStorage)
 */
const WORKOUT_STORAGE_KEY = 'WORKOUT_LOGGER_RASCUNHO';

function escaparHtml(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function gerarIdRegistro() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function ehSerieTrabalho(s) {
  return !(s && (s.aquecimento === true || String(s.observacao || '').indexOf('[Aquecimento]') === 0));
}

const WorkoutCache = {
  salvar: function() {
    try {
      var inputs = document.querySelectorAll('#input-peso, #input-reps, #input-rpe, #input-obs-serie, #input-obs-geral');
      var dadosInputs = {};

      inputs.forEach(function(input, idx) {
        var chave = input.id || ('input_' + idx);
        dadosInputs[chave] = input.value;
      });

      var rascunho = {
        timestamp: new Date().getTime(),
        dadosInputs: dadosInputs
      };

      localStorage.setItem(WORKOUT_STORAGE_KEY, JSON.stringify(rascunho));
    } catch (e) {
      console.warn('Erro ao salvar rascunho:', e);
    }
  },

  restaurar: function() {
    try {
      var rascunhoBruto = localStorage.getItem(WORKOUT_STORAGE_KEY);
      if (!rascunhoBruto) return;

      var rascunho = JSON.parse(rascunhoBruto);
      var dozeHoras = 12 * 60 * 60 * 1000;
      if (new Date().getTime() - rascunho.timestamp > dozeHoras) {
        this.limpar();
        return;
      }

      if (rascunho.dadosInputs) {
        Object.keys(rascunho.dadosInputs).forEach(function(chave) {
          var el = document.getElementById(chave);
          if (el && rascunho.dadosInputs[chave] !== undefined) {
            el.value = rascunho.dadosInputs[chave];
          }
        });
      }
      if (typeof app !== 'undefined' && app.atualizarPreview1RM) {
        app.atualizarPreview1RM();
      }
    } catch (e) {
      console.error('Erro ao restaurar rascunho:', e);
    }
  },

  limpar: function() {
    localStorage.removeItem(WORKOUT_STORAGE_KEY);
  }
};

/**
 * MÓDULO DE SESSÃO ATIVA (recuperar treino interrompido)
 */
const WORKOUT_SESSAO_KEY = 'WORKOUT_LOGGER_SESSAO_ATIVA';

const SessaoCache = {
  salvar: function (dados) {
    try {
      dados.timestamp = Date.now();
      localStorage.setItem(WORKOUT_SESSAO_KEY, JSON.stringify(dados));
    } catch (e) {
      console.warn('Erro ao salvar sessão do treino:', e);
    }
  },

  obter: function () {
    try {
      var bruto = localStorage.getItem(WORKOUT_SESSAO_KEY);
      if (!bruto) return null;

      var sessao = JSON.parse(bruto);
      var dozeHoras = 12 * 60 * 60 * 1000;
      if (Date.now() - sessao.timestamp > dozeHoras) {
        this.limpar();
        return null;
      }
      return sessao;
    } catch (e) {
      return null;
    }
  },

  limpar: function () {
    localStorage.removeItem(WORKOUT_SESSAO_KEY);
  }
};

/**
 * MÓDULO DE FILA OFFLINE
 */
const WORKOUT_FILA_KEY = 'WORKOUT_LOGGER_FILA_PENDENTE';
const WORKOUT_FALHAS_KEY = 'WORKOUT_LOGGER_FILA_FALHAS';

const FilaOffline = {
  listar: function () {
    try {
      var bruto = localStorage.getItem(WORKOUT_FILA_KEY);
      return bruto ? JSON.parse(bruto) : [];
    } catch (e) {
      return [];
    }
  },

  listarFalhas: function () {
    try {
      var bruto = localStorage.getItem(WORKOUT_FALHAS_KEY);
      return bruto ? JSON.parse(bruto) : [];
    } catch (e) {
      return [];
    }
  },

  salvarLista: function (lista) {
    try {
      localStorage.setItem(WORKOUT_FILA_KEY, JSON.stringify(lista));
    } catch (e) {
      console.warn('Erro ao salvar fila offline:', e);
    }
  },

  enfileirar: function (tipo, payload) {
    var lista = this.listar();
    lista.push({
      id: Date.now() + '_' + Math.random().toString(36).slice(2),
      tipo: tipo,
      payload: payload,
      timestamp: Date.now()
    });
    this.salvarLista(lista);
    atualizarStatusConexao();
  },

  remover: function (id) {
    var lista = this.listar().filter(function (item) { return item.id !== id; });
    this.salvarLista(lista);
    atualizarStatusConexao();
  },

  tamanho: function () {
    return this.listar().length;
  },

  processando: false,

  processar: function () {
    if (this.processando) return;
    if (!navigator.onLine) return;

    var lista = this.listar();
    if (lista.length === 0) return;

    var item = lista[0];
    this.processando = true;

    var finalizarProcessamento = function (continuar) {
      FilaOffline.processando = false;
      if (continuar) FilaOffline.processar();
    };

    var acaoPorTipo = {
      exercicio: 'salvarExercicioCompleto',
      treino: 'finalizarTreino',
      cardio: 'salvarCardio'
    };
    var acao = acaoPorTipo[item.tipo];

    if (!acao) {
      FilaOffline.remover(item.id);
      finalizarProcessamento(true);
      return;
    }

    apiPost(acao, item.payload)
      .then(function () {
        FilaOffline.remover(item.id);
        finalizarProcessamento(true);
      })
      .catch(function (err) {
        console.warn('Falha ao sincronizar item da fila offline, tentando novamente mais tarde:', err);

        if (err && err.erroApi) {
          var atual = FilaOffline.listar();
          var idx = atual.findIndex(function (i) { return i.id === item.id; });
          if (idx !== -1) {
            atual[idx].tentativas = (atual[idx].tentativas || 0) + 1;
            if (atual[idx].tentativas >= 5) {
              var falho = atual.splice(idx, 1)[0];
              falho.ultimoErro = err.message;
              try {
                var falhas = JSON.parse(localStorage.getItem(WORKOUT_FALHAS_KEY) || '[]');
                falhas.push(falho);
                localStorage.setItem(WORKOUT_FALHAS_KEY, JSON.stringify(falhas));
              } catch (e) {}
              FilaOffline.salvarLista(atual);
              atualizarStatusConexao();
              finalizarProcessamento(true);
              return;
            }
            FilaOffline.salvarLista(atual);
          }
        }
        finalizarProcessamento(false);
      });
  }
};

function atualizarStatusConexao() {
  var el = document.getElementById('status-conexao');
  if (!el) return;

  var pendentes = FilaOffline.tamanho();
  var falhas = FilaOffline.listarFalhas().length;

  if (!navigator.onLine) {
    el.className = 'offline';
    el.innerText = pendentes > 0
      ? '📴 Sem internet — ' + pendentes + ' registro(s) salvo(s) no aparelho, aguardando conexão'
      : '📴 Sem internet — os próximos registros serão salvos no aparelho';
  } else if (pendentes > 0) {
    el.className = 'sincronizando';
    el.innerText = '🔄 Sincronizando ' + pendentes + ' registro(s) pendente(s)...';
  } else if (falhas > 0) {
    el.className = 'offline';
    el.innerText = '⚠️ ' + falhas + ' registro(s) falharam ao sincronizar (ver WORKOUT_LOGGER_FILA_FALHAS)';
  } else {
    el.className = '';
    el.innerText = '';
  }
}

window.addEventListener('online', function () {
  atualizarStatusConexao();
  FilaOffline.processar();
});

window.addEventListener('offline', function () {
  atualizarStatusConexao();
});

setInterval(function () {
  if (navigator.onLine) FilaOffline.processar();
}, 30000);

/**
 * MÓDULO DE SUGESTÕES
 */
const WORKOUT_ACADEMIAS_KEY = 'WORKOUT_LOGGER_ACADEMIAS';
const WORKOUT_CARDIO_TIPOS_KEY = 'WORKOUT_LOGGER_CARDIO_TIPOS';

const Sugestoes = {
  obter: function (chave) {
    try {
      var bruto = localStorage.getItem(chave);
      return bruto ? JSON.parse(bruto) : [];
    } catch (e) {
      return [];
    }
  },

  adicionar: function (chave, valor) {
    valor = (valor || '').trim();
    if (!valor) return;

    var lista = this.obter(chave);
    var idxExistente = lista.findIndex(function (v) { return v.toLowerCase() === valor.toLowerCase(); });
    if (idxExistente !== -1) lista.splice(idxExistente, 1);
    lista.unshift(valor);
    lista = lista.slice(0, 20);

    try {
      localStorage.setItem(chave, JSON.stringify(lista));
    } catch (e) {
      console.warn('Erro ao salvar sugestão:', e);
    }
  },

  preencherDatalist: function (idDatalist, chave) {
    var el = document.getElementById(idDatalist);
    if (!el) return;

    el.innerHTML = '';
    this.obter(chave).forEach(function (valor) {
      var opt = document.createElement('option');
      opt.value = valor;
      el.appendChild(opt);
    });
  }
};

/**
 * Workout Logger - Client Side Engine
 */
var app = (function () {
  var estado = {
    isAquecimento: false,
    rotinaAtual: null,
    rotinaEscolhida: null,
    academiaAtual: '',
    exercicios: [],
    indexExercicioAtual: 0,
    seriesExercicioAtual: [],
    historicoExercicioAtual: null,
    recordeAtual: null,

    limiteAvisoMin: 3,
    limiteAlertaMin: 6,

    indexSerieEmEdicao: null,

    timerTreinoId: null,
    tempoTreinoSegundos: 0,

    timerExercicioId: null,
    tempoExercicioSegundos: 0,

    timerDescansoId: null,
    tempoDescansoSegundos: 0,

    resumoExerciciosFinalizados: []
  };

  var tempoInicioTreino = null;
  var tempoInicioExercicio = null;
  var tempoInicioDescanso = null;

  var cronometroModalId = null;

  var calendarioAnoAtual = null;
  var calendarioMesAtual = null;

  var motivacaoCardioSelecionada = null;
  var relatorioPendente = false;

  function isTreinoAtivo() {
    return estado.timerTreinoId !== null || relatorioPendente;
  }

  function calcular1RM(peso, reps) {
    var p = parseFloat(peso) || 0;
    var r = parseInt(reps, 10) || 0;

    if (p <= 0 || r <= 0) return 0;
    if (r === 1) return p;

    return p * (1 + r / 30);
  }

  function atualizarPreview1RM() {
    var preview = document.getElementById('preview-1rm');
    if (!preview) return;

    var peso = document.getElementById('input-peso').value;
    var reps = document.getElementById('input-reps').value;
    var est = calcular1RM(peso, reps);

    preview.innerText = est > 0 ? '1RM estimado: ' + est.toFixed(1) + ' kg' : '1RM estimado: --';
  }

  // CRONÔMETRO DE DESCANSO EM TELA CHEIA
  function abrirCronometroDescanso() {
    var ex = estado.exercicios[estado.indexExercicioAtual];
    var inicioModal = Date.now();

    var displayTempo = document.getElementById('modal-cronometro-tempo');
    var displayExercicio = document.getElementById('modal-cronometro-exercicio');

    displayTempo.innerText = '00:00';
    displayExercicio.innerText = ex ? ex.exercicio : '';

    document.getElementById('modal-cronometro').classList.remove('hidden');

    if (cronometroModalId) clearInterval(cronometroModalId);
    cronometroModalId = setInterval(function () {
      var segundosDecorridos = Math.floor((Date.now() - inicioModal) / 1000);
      var mins = Math.floor(segundosDecorridos / 60);
      var segs = segundosDecorridos % 60;
      var mStr = mins < 10 ? '0' + mins : mins;
      var sStr = segs < 10 ? '0' + segs : segs;
      displayTempo.innerText = mStr + ':' + sStr;
    }, 1000);
  }

  function fecharCronometroDescanso() {
    document.getElementById('modal-cronometro').classList.add('hidden');
    if (cronometroModalId) {
      clearInterval(cronometroModalId);
      cronometroModalId = null;
    }
  }

  function calcularVolumeExercicioCliente(series) {
    var total = 0;
    series.filter(ehSerieTrabalho).forEach(function (s) {
      total += (parseFloat(s.peso) || 0) * (parseInt(s.repeticoes, 10) || 0);
    });
    return total;
  }

  function calcularRpeMedioCliente(series) {
    var soma = 0, contador = 0;
    series.filter(ehSerieTrabalho).forEach(function (s) {
      var r = parseFloat(s.rpe) || 0;
      if (r > 0) { soma += r; contador++; }
    });
    return contador > 0 ? soma / contador : 0;
  }

  function calcularMaior1RMCliente(series) {
    var maior = 0;
    series.filter(ehSerieTrabalho).forEach(function (s) {
      var est = calcular1RM(s.peso, s.repeticoes);
      if (est > maior) maior = est;
    });
    return maior;
  }

  function salvarSessao() {
    if (!estado.rotinaAtual) return;
    SessaoCache.salvar({
      rotinaAtual: estado.rotinaAtual,
      academiaAtual: estado.academiaAtual,
      exercicios: estado.exercicios,
      indexExercicioAtual: estado.indexExercicioAtual,
      seriesExercicioAtual: estado.seriesExercicioAtual,
      resumoExerciciosFinalizados: estado.resumoExerciciosFinalizados,
      tempoInicioTreino: tempoInicioTreino,
      limiteAvisoMin: estado.limiteAvisoMin,
      limiteAlertaMin: estado.limiteAlertaMin
    });
  }

  /**
   * FINALIZAÇÃO ANTECIPADA DO TREINO:
   * Se houver séries já registradas no exercício atual, salva esse exercício antes
   * de gerar e exibir o relatório do treino em andamento.
   */
  function confirmarEncerrarTreino() {
    var temSeriesAtuais = estado.seriesExercicioAtual && estado.seriesExercicioAtual.length > 0;
    var msg = temSeriesAtuais
      ? "Você tem " + estado.seriesExercicioAtual.length + " série(s) registrada(s) no exercício atual.\n\nDeseja salvar esse exercício e encerrar o treino agora?"
      : "Deseja realmente finalizar o treino agora e ver o relatório?";

    if (!confirm(msg)) return;

    if (!temSeriesAtuais) {
      exibirRelatorioFinal();
      return;
    }

    pararTimerExercicio();
    pararTimerDescanso();

    var exAtual = estado.exercicios[estado.indexExercicioAtual];
    var tempoFormatado = formatarTempo(estado.tempoExercicioSegundos);
    var seriesDoExercicio = estado.seriesExercicioAtual.slice();

    var payload = {
      idRegistro: gerarIdRegistro(),
      treino: estado.rotinaAtual,
      exercicio: exAtual.exercicio,
      tempoExercicio: tempoFormatado,
      series: seriesDoExercicio
    };

    var resumoLocal = {
      volume: calcularVolumeExercicioCliente(seriesDoExercicio),
      rpeMedio: calcularRpeMedioCliente(seriesDoExercicio),
      maior1RM: calcularMaior1RMCliente(seriesDoExercicio)
    };

    function registrarEEncerrar(resumo) {
      if (resumo && resumo.novosRecordes && resumo.novosRecordes.length > 0) {
        mostrarAvisoRecorde(exAtual.exercicio, resumo.novosRecordes);
      }
      estado.resumoExerciciosFinalizados.push({
        exercicio: exAtual.exercicio,
        seriesCount: seriesDoExercicio.length,
        volume: resumo.volume,
        rpeMedio: resumo.rpeMedio,
        maior1RM: resumo.maior1RM,
        seriesData: seriesDoExercicio
      });
      estado.seriesExercicioAtual = [];
      estado.indexExercicioAtual++;
      salvarSessao();
      exibirRelatorioFinal();
    }

    if (!navigator.onLine) {
      FilaOffline.enfileirar('exercicio', payload);
      registrarEEncerrar(resumoLocal);
      return;
    }

    mostrarLoading('Salvando exercício atual antes de encerrar...');
    apiPost('salvarExercicioCompleto', payload)
      .then(function (resumoServidor) {
        ocultarLoading();
        registrarEEncerrar(resumoServidor || resumoLocal);
      })
      .catch(function (err) {
        ocultarLoading();
        console.warn('Falha ao salvar exercício online ao encerrar antecipadamente, enfileirando:', err);
        FilaOffline.enfileirar('exercicio', payload);
        registrarEEncerrar(resumoLocal);
      });
  }

  // INICIALIZAÇÃO
  function init() {
    atualizarStatusConexao();
    FilaOffline.processar();

    var sessao = SessaoCache.obter();
    if (sessao && sessao.rotinaAtual && sessao.exercicios && sessao.exercicios.length > 0) {
      var minutosAtras = Math.max(0, Math.floor((Date.now() - sessao.timestamp) / 60000));
      var continuar = confirm(
        'Encontramos um treino em andamento: "' + sessao.rotinaAtual + '" (última atividade há ' + minutosAtras + ' min).\n\nDeseja continuar de onde parou?'
      );

      if (continuar) {
        restaurarSessao(sessao);
        return;
      }
      SessaoCache.limpar();
    }

    carregarRotinas();
  }

  // RESTAURA UM TREINO INTERROMPIDO A PARTIR DA SESSÃO SALVA
  function restaurarSessao(sessao) {
    estado.rotinaAtual = sessao.rotinaAtual;
    estado.academiaAtual = sessao.academiaAtual || '';
    estado.exercicios = sessao.exercicios;
    estado.indexExercicioAtual = sessao.indexExercicioAtual;
    estado.resumoExerciciosFinalizados = sessao.resumoExerciciosFinalizados || [];
    estado.limiteAvisoMin = sessao.limiteAvisoMin || 3;
    estado.limiteAlertaMin = sessao.limiteAlertaMin || 6;

    atualizarListaExercicios(sessao.exercicios);
    document.getElementById('app-title').innerText = sessao.rotinaAtual;

    pararTimerTreino();
    tempoInicioTreino = sessao.tempoInicioTreino || Date.now();
    document.getElementById('timer-display').classList.remove('hidden');
    var horarioInicioEl = document.getElementById('horario-inicio-display');
    if (horarioInicioEl) {
      horarioInicioEl.innerText = 'Início: ' + formatarHorario(tempoInicioTreino);
      horarioInicioEl.classList.remove('hidden');
    }
    var tempoDescansoHeaderElRestaurado = document.getElementById('tempo-descanso-header');
    if (tempoDescansoHeaderElRestaurado) tempoDescansoHeaderElRestaurado.classList.remove('hidden');
    var btnAntecipado = document.getElementById('btn-encerrar-antecipado');
    if (btnAntecipado) btnAntecipado.classList.remove('hidden');
    estado.timerTreinoId = setInterval(function () {
      var msPassados = Date.now() - tempoInicioTreino;
      estado.tempoTreinoSegundos = Math.floor(msPassados / 1000);
      document.getElementById('timer-display').innerText = formatarTempo(estado.tempoTreinoSegundos);
    }, 1000);

    if (estado.indexExercicioAtual < estado.exercicios.length) {
      carregarExercicioAtual(sessao.seriesExercicioAtual || []);
    } else {
      exibirRelatorioFinal();
    }
  }

  // NAVEGAÇÃO E REGRAS DE TELA
  function mostrarTela(idTela) {
    document.getElementById('tela-menu').classList.add('hidden');
    document.getElementById('tela-pre-treino').classList.add('hidden');
    document.getElementById('tela-treino').classList.add('hidden');
    document.getElementById('tela-relatorio').classList.add('hidden');
    document.getElementById('tela-cardio-registro').classList.add('hidden');
    document.getElementById('tela-progresso').classList.add('hidden');
    document.getElementById(idTela).classList.remove('hidden');

    if (idTela === 'tela-menu') {
      if (calendarioAnoAtual === null) {
        inicializarCalendario();
      } else {
        carregarCalendario();
      }
    }
  }

  function mostrarLoading(mensagem) {
    var overlay = document.getElementById('loading-overlay');
    var txt = document.getElementById('loading-text');
    if (txt && mensagem) txt.innerText = mensagem;
    overlay.classList.remove('hidden');
  }

  function ocultarLoading() {
    document.getElementById('loading-overlay').classList.add('hidden');
  }

  // CARREGAMENTO DAS ROTINAS
  function carregarRotinas() {
    mostrarLoading('Carregando rotinas...');
    apiGet('listarRotinas')
      .then(function (rotinas) {
        var container = document.getElementById('lista-rotinas');
        container.innerHTML = '';

        rotinas.forEach(function (rotina) {
          var item = document.createElement('div');
          item.className = 'menu-item';
          item.innerText = rotina;
          item.onclick = function () { escolherRotina(rotina); };
          container.appendChild(item);
        });

        ocultarLoading();
        mostrarTela('tela-menu');
      })
      .catch(function (err) {
        ocultarLoading();
        alert("Erro ao carregar rotinas: " + err.message);
      });
  }

  function atualizarListaExercicios(exercicios) {
    var select = document.getElementById('select-exercicio');
    if (select) {
      select.innerHTML = '<option value="">Selecione um exercício...</option>';
      exercicios.forEach(function(item) {
        var opt = document.createElement('option');
        opt.value = item.exercicio;
        opt.innerText = item.exercicio;
        select.appendChild(opt);
      });
    }
  }

  function selecionarExercicio(nomeExercicio) {
    if (!nomeExercicio) return;
    var idx = estado.exercicios.findIndex(function(item) {
      return item.exercicio.toLowerCase() === nomeExercicio.toLowerCase();
    });

    if (idx !== -1) {
      estado.indexExercicioAtual = idx;
      carregarExercicioAtual();
    }
  }

  function exercicioAnterior() {
    if (estado.indexExercicioAtual === 0) {
      var sair = confirm(
        "Você está no primeiro exercício. Deseja sair do treino e voltar ao menu?\n\n" +
        "Séries deste exercício ainda não finalizadas serão perdidas."
      );
      if (!sair) return;

      pararTimerTreino();
      pararTimerExercicio();
      pararTimerDescanso();
      SessaoCache.limpar();
      relatorioPendente = false;

      document.getElementById('timer-display').classList.add('hidden');
      document.getElementById('app-title').innerText = "Workout Logger";
      var exercicioDisplay = document.getElementById('exercicio-atual-display');
      if (exercicioDisplay) exercicioDisplay.classList.add('hidden');
      var tempoDescansoHeaderElSaida = document.getElementById('tempo-descanso-header');
      if (tempoDescansoHeaderElSaida) tempoDescansoHeaderElSaida.classList.add('hidden');
      var btnAntecipado = document.getElementById('btn-encerrar-antecipado');
      if (btnAntecipado) btnAntecipado.classList.add('hidden');

      mostrarTela('tela-menu');
      return;
    }

    estado.indexExercicioAtual--;

    var exercicioAlvo = estado.exercicios[estado.indexExercicioAtual].exercicio;
    var resumoAnterior = null;

    var ultimoResumo = estado.resumoExerciciosFinalizados[estado.resumoExerciciosFinalizados.length - 1];
    if (ultimoResumo && ultimoResumo.exercicio === exercicioAlvo) {
      resumoAnterior = estado.resumoExerciciosFinalizados.pop();
    }

    carregarExercicioAtual(resumoAnterior ? (resumoAnterior.seriesData || []) : []);
    salvarSessao();
  }

  function escolherRotina(nomeRotina) {
    estado.rotinaEscolhida = nomeRotina;
    document.getElementById('pre-treino-nome-rotina').innerText = nomeRotina;
    Sugestoes.preencherDatalist('lista-academias', WORKOUT_ACADEMIAS_KEY);
    document.getElementById('input-academia-inicio').value = '';
    mostrarTela('tela-pre-treino');
  }

  function confirmarInicioTreino() {
    var academia = document.getElementById('input-academia-inicio').value.trim();
    estado.academiaAtual = academia;
    Sugestoes.adicionar(WORKOUT_ACADEMIAS_KEY, academia);

    if (estado.rotinaEscolhida.toLowerCase() === 'cardio') {
      prepararTelaCardio();
      return;
    }

    selecionarRotina(estado.rotinaEscolhida);
  }

  function prepararTelaCardio() {
    document.getElementById('cardio-academia-display').innerText = 'Academia: ' + (estado.academiaAtual || '--');
    document.getElementById('input-cardio-tipo-registro').value = '';
    document.getElementById('input-cardio-duracao-registro').value = '';
    document.getElementById('input-cardio-bpm').value = '';
    document.getElementById('input-cardio-obs-registro').value = '';
    Sugestoes.preencherDatalist('lista-cardio-tipos', WORKOUT_CARDIO_TIPOS_KEY);

    motivacaoCardioSelecionada = null;
    document.querySelectorAll('#seletor-motivacao .motivacao-opcao').forEach(function (btn) {
      btn.classList.remove('selecionada');
    });

    mostrarTela('tela-cardio-registro');
  }

  function selecionarMotivacao(valor) {
    motivacaoCardioSelecionada = valor;
    document.querySelectorAll('#seletor-motivacao .motivacao-opcao').forEach(function (btn) {
      btn.classList.toggle('selecionada', parseInt(btn.dataset.valor, 10) === valor);
    });
  }

  function salvarCardio() {
    var tipo = document.getElementById('input-cardio-tipo-registro').value.trim();
    var duracao = document.getElementById('input-cardio-duracao-registro').value;
    var bpm = document.getElementById('input-cardio-bpm').value;
    var obs = document.getElementById('input-cardio-obs-registro').value.trim();

    if (motivacaoCardioSelecionada === null) {
      alert("Selecione sua motivação de início (0 a 5) antes de salvar.");
      return;
    }

    var payload = {
      idRegistro: gerarIdRegistro(),
      academia: estado.academiaAtual,
      tipo: tipo,
      duracao: duracao,
      bpmMedio: bpm,
      motivacaoInicio: motivacaoCardioSelecionada,
      observacao: obs
    };

    Sugestoes.adicionar(WORKOUT_CARDIO_TIPOS_KEY, tipo);

    function concluirCardio() {
      mostrarTela('tela-menu');
    }

    if (!navigator.onLine) {
      FilaOffline.enfileirar('cardio', payload);
      alert("Sem internet no momento — o cardio foi salvo no aparelho e será enviado assim que a conexão voltar.");
      concluirCardio();
      return;
    }

    mostrarLoading('Salvando cardio...');
    apiPost('salvarCardio', payload)
      .then(function () {
        ocultarLoading();
        alert("Cardio registrado com sucesso!");
        concluirCardio();
      })
      .catch(function (err) {
        ocultarLoading();
        console.warn('Falha ao salvar cardio online, será sincronizado depois:', err);
        FilaOffline.enfileirar('cardio', payload);
        alert("Não consegui conectar agora — o cardio foi salvo no aparelho e será enviado assim que a conexão voltar.");
        concluirCardio();
      });
  }

  // CALENDÁRIO DE CONSTÂNCIA
  function inicializarCalendario() {
    var hoje = new Date();
    calendarioAnoAtual = hoje.getFullYear();
    calendarioMesAtual = hoje.getMonth() + 1;
    carregarCalendario();
  }

  function mudarMesCalendario(delta) {
    calendarioMesAtual += delta;
    if (calendarioMesAtual > 12) { calendarioMesAtual = 1; calendarioAnoAtual++; }
    if (calendarioMesAtual < 1) { calendarioMesAtual = 12; calendarioAnoAtual--; }
    carregarCalendario();
  }

  function carregarCalendario() {
    var nomesMeses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    var labelEl = document.getElementById('calendario-mes-label');
    if (labelEl) labelEl.innerText = nomesMeses[calendarioMesAtual - 1] + ' ' + calendarioAnoAtual;

    apiGet('calendarioMes', { ano: calendarioAnoAtual, mes: calendarioMesAtual })
      .then(function (dados) {
        renderizarCalendario(dados || {});
      })
      .catch(function (err) {
        console.warn('Erro ao carregar calendário de constância:', err);
        renderizarCalendario({});
      });
  }

  function renderizarCalendario(dados) {
    var container = document.getElementById('calendario-treinos');
    if (!container) return;

    var primeiroDiaSemana = new Date(calendarioAnoAtual, calendarioMesAtual - 1, 1).getDay();
    var totalDias = new Date(calendarioAnoAtual, calendarioMesAtual, 0).getDate();
    var hoje = new Date();
    var ehMesAtual = (hoje.getFullYear() === calendarioAnoAtual && (hoje.getMonth() + 1) === calendarioMesAtual);

    var html = '';
    ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].forEach(function (letra) {
      html += '<div class="calendario-dia-semana">' + letra + '</div>';
    });

    for (var i = 0; i < primeiroDiaSemana; i++) {
      html += '<div class="calendario-dia vazio"></div>';
    }

    for (var dia = 1; dia <= totalDias; dia++) {
      var mesStr = ('0' + calendarioMesAtual).slice(-2);
      var diaStr = ('0' + dia).slice(-2);
      var chave = calendarioAnoAtual + '-' + mesStr + '-' + diaStr;
      var info = dados[chave];

      var cores = [];
      var labels = [];
      if (info) {
        if (info.upper) { cores.push('var(--cal-upper)'); labels.push(info.upper === true ? 'U' : 'U' + info.upper); }
        if (info.lower) { cores.push('var(--cal-lower)'); labels.push(info.lower === true ? 'L' : 'L' + info.lower); }
        if (info.cardio) { cores.push('var(--cal-cardio)'); labels.push('Cardio'); }
      }

      var estiloFundo = '';
      if (cores.length === 1) {
        estiloFundo = 'background-color: ' + cores[0] + ';';
      } else if (cores.length > 1) {
        var fatia = 100 / cores.length;
        var stops = [];
        cores.forEach(function (cor, idx) {
          stops.push(cor + ' ' + (idx * fatia) + '%', cor + ' ' + ((idx + 1) * fatia) + '%');
        });
        estiloFundo = 'background: linear-gradient(135deg, ' + stops.join(', ') + ');';
      }

      var classes = 'calendario-dia' +
        (cores.length > 0 ? ' treinado' : '') +
        ((ehMesAtual && dia === hoje.getDate()) ? ' hoje' : '');

      html += '<div class="' + classes + '" style="' + estiloFundo + '">' +
                '<span class="dia-numero">' + dia + '</span>' +
                (labels.length > 0 ? '<span class="dia-label">' + labels.join('/') + '</span>' : '') +
              '</div>';
    }

    container.innerHTML = html;
  }

  // INÍCIO DO TREINO
  function selecionarRotina(nomeRotina) {
    mostrarLoading('Carregando exercícios de ' + nomeRotina + '...');
    estado.rotinaAtual = nomeRotina;

    apiGet('carregarExercicios', { rotina: nomeRotina })
      .then(function (resposta) {
        ocultarLoading();
        var exercicios = resposta ? resposta.exercicios : [];

        if (!exercicios || exercicios.length === 0) {
          alert("Nenhum exercício cadastrado na aba " + nomeRotina);
          return;
        }

        atualizarListaExercicios(exercicios);
        estado.exercicios = exercicios;
        estado.indexExercicioAtual = 0;
        estado.resumoExerciciosFinalizados = [];
        estado.limiteAvisoMin = (resposta && resposta.limiteAvisoMin) || 3;
        estado.limiteAlertaMin = (resposta && resposta.limiteAlertaMin) || 6;

        iniciarTimerTreino();
        document.getElementById('app-title').innerText = nomeRotina;
        salvarSessao();
        carregarExercicioAtual();
      })
      .catch(function (err) {
        ocultarLoading();
        alert("Erro ao carregar treino: " + err.message);
      });
  }

  // CARREGAR EXERCÍCIO DA FILA
  function carregarExercicioAtual(seriesIniciais) {
    var ex = estado.exercicios[estado.indexExercicioAtual];
    estado.seriesExercicioAtual = Array.isArray(seriesIniciais) ? seriesIniciais : [];
    estado.indexSerieEmEdicao = null;

    pararTimerDescanso();
    document.getElementById('tempo-descanso-display').innerText = "--:--";
    document.getElementById('ex-nome').innerText = ex.exercicio;

    var grupos = ex.grupoPrincipal;
    if (ex.grupoSecundario) {
      grupos += " / " + ex.grupoSecundario;
    }
    document.getElementById('ex-grupos').innerText = grupos;
    document.getElementById('ex-series-alvo').innerText = ex.seriesAlvo;

    var exercicioDisplay = document.getElementById('exercicio-atual-display');
    if (exercicioDisplay) {
      exercicioDisplay.innerText = ex.exercicio;
      exercicioDisplay.classList.remove('hidden');
    }

    var selectEx = document.getElementById('select-exercicio');
    if (selectEx) selectEx.value = ex.exercicio;

    atualizarPainelInformacoesSuperiores();
    cancelarEdicaoSerie();
    atualizarTabelaSeries();
    iniciarTimerExercicio();

    estado.recordeAtual = null;
    mostrarLoading('Buscando histórico...');
    Promise.all([
      apiGet('historicoExercicio', { exercicio: ex.exercicio }),
      apiGet('recordesExercicio', { exercicio: ex.exercicio }).catch(function () { return null; })
    ])
      .then(function (resultados) {
        ocultarLoading();
        estado.historicoExercicioAtual = resultados[0];
        estado.recordeAtual = resultados[1];
        renderizarHistorico(resultados[0]);
        atualizarTabelaSeries();
        mostrarTela('tela-treino');
      })
      .catch(function (err) {
        ocultarLoading();
        estado.historicoExercicioAtual = null;
        estado.recordeAtual = null;
        renderizarHistorico(null);
        mostrarTela('tela-treino');
      });
  }

  function atualizarPainelInformacoesSuperiores() {
    var ex = estado.exercicios[estado.indexExercicioAtual];
    var seriesFeitas = estado.seriesExercicioAtual.length;
    var restantes = ex.seriesAlvo - seriesFeitas;
    if (restantes < 0) restantes = 0;

    var alvoEl = document.getElementById('ex-series-alvo');
    if (alvoEl) alvoEl.innerText = ex.seriesAlvo;

    var restantesEl = document.getElementById('series-restantes-display');
    if (restantesEl) restantesEl.innerText = restantes;

    var proximoExNode = document.getElementById('proximo-exercicio-display');
    if (estado.indexExercicioAtual + 1 < estado.exercicios.length) {
      var proxEx = estado.exercicios[estado.indexExercicioAtual + 1];
      proximoExNode.innerText = proxEx.exercicio;
    } else {
      proximoExNode.innerText = "Nenhum (Último exercício)";
    }
  }

  function renderizarHistorico(historico) {
    var container = document.getElementById('ex-historico-conteudo');
    container.innerHTML = '';

    var faixaRecorde = '';
    var rec = estado.recordeAtual;
    if (rec && rec.rm && rec.rm.valor > 0) {
      faixaRecorde = '<div style="font-size:0.8rem; margin-bottom:8px; color:var(--text-main);">🏆 Seu recorde: <strong style="color:var(--primary);">' +
        rec.rm.valor.toFixed(1) + ' kg</strong> de 1RM est. (' + rec.rm.peso + 'kg x ' + rec.rm.reps + ') · maior carga <strong>' +
        rec.carga.peso + ' kg</strong></div>';
    }

    if (!historico || !historico.series || historico.series.length === 0) {
      container.innerHTML = faixaRecorde + '<p style="font-size:0.85rem; color:var(--text-muted);">Nenhum registro anterior encontrado.</p>';
      return;
    }

    var serieAtualNum = estado.seriesExercicioAtual.length + 1;
    var infoTempo = historico.tempoExercicio
      ? ' · <span style="color:var(--text-muted); font-weight:500;">⏱️ Tempo: ' + escaparHtml(historico.tempoExercicio) + '</span>'
      : '';
    var html = faixaRecorde +
      '<div style="font-size:0.75rem; color:var(--primary); margin-bottom:6px; font-weight:600;">DATA: ' +
      escaparHtml(historico.data) + infoTempo + '</div>';

    historico.series.forEach(function (s) {
      var obsText = s.observacao ? ' <span style="color:var(--text-muted);">(' + escaparHtml(s.observacao) + ')</span>' : '';
      var classeAtual = (s.numeroSerie === serieAtualNum) ? ' history-item-atual' : '';
      html += '<div class="history-item' + classeAtual + '">' +
                '<span>S' + s.numeroSerie + ': ' + s.peso + 'kg x ' + s.repeticoes + ' reps</span>' +
                '<span>RPE ' + s.rpe + obsText + '</span>' +
              '</div>';
    });

    container.innerHTML = html;
  }

  // REGISTRO OU ATUALIZAÇÃO DE SÉRIE
  function salvarSerie() {
    var peso = parseFloat(document.getElementById('input-peso').value);
    var reps = parseInt(document.getElementById('input-reps').value, 10);
    var rpe = parseFloat(document.getElementById('input-rpe').value);
    var obsInput = document.getElementById('input-obs-serie');
    var observacaoOriginal = obsInput ? obsInput.value : '';

    if (isNaN(peso) || isNaN(reps) || peso <= 0 || reps <= 0) {
      alert("Por favor, informe valores válidos para peso e repetições.");
      return;
    }

    if (isNaN(rpe) || rpe < 1 || rpe > 10) {
      rpe = 0;
    }

    var observacaoFinal = estado.isAquecimento 
      ? "[Aquecimento] " + observacaoOriginal 
      : observacaoOriginal;

    var dadosSerie = {
      peso: peso,
      repeticoes: reps,
      rpe: rpe,
      observacao: observacaoFinal,
      aquecimento: estado.isAquecimento,
      est1RM: calcular1RM(peso, reps)
    };

    if (estado.indexSerieEmEdicao !== null) {
      estado.seriesExercicioAtual[estado.indexSerieEmEdicao] = dadosSerie;
    } else {
      estado.seriesExercicioAtual.push(dadosSerie);
      iniciarTimerDescanso();
    }

    if (estado.isAquecimento) {
      toggleAquecimento();
    }

    atualizarTabelaSeries();
    atualizarPainelInformacoesSuperiores();
    renderizarHistorico(estado.historicoExercicioAtual);
    cancelarEdicaoSerie();
    WorkoutCache.salvar();
    salvarSessao();
  }

  function editarSerie(index) {
    var s = estado.seriesExercicioAtual[index];
    if (!s) return;

    estado.indexSerieEmEdicao = index;
    document.getElementById('input-peso').value = s.peso;
    document.getElementById('input-reps').value = s.repeticoes;
    document.getElementById('input-rpe').value = s.rpe || '';
    
    var limpaObs = s.observacao ? s.observacao.replace("[Aquecimento] ", "") : "";
    document.getElementById('input-obs-serie').value = limpaObs;

    if (!ehSerieTrabalho(s) !== estado.isAquecimento) toggleAquecimento();

    document.getElementById('form-serie-titulo').innerText = "Editar Série S" + (index + 1);
    document.getElementById('btn-salvar-serie').innerText = "Atualizar Série";
    document.getElementById('btn-cancelar-edicao').classList.remove('hidden');
    atualizarPreview1RM();
  }

  function cancelarEdicaoSerie() {
    estado.indexSerieEmEdicao = null;
    document.getElementById('input-reps').value = '';
    document.getElementById('input-rpe').value = '';
    document.getElementById('input-obs-serie').value = '';

    document.getElementById('form-serie-titulo').innerText = "Registrar Série";
    document.getElementById('btn-salvar-serie').innerText = "Salvar Série";
    document.getElementById('btn-cancelar-edicao').classList.add('hidden');
    atualizarPreview1RM();
  }

  function atualizarTabelaSeries() {
    var tbody = document.getElementById('tabela-series-correntes');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (estado.seriesExercicioAtual.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#71717a; padding: 12px 0; font-size:0.8rem;">Nenhuma série salva ainda.</td></tr>';
      return;
    }

    var maior1RMSessao = 0;
    estado.seriesExercicioAtual.filter(ehSerieTrabalho).forEach(function (s) {
      var est = (typeof s.est1RM === 'number') ? s.est1RM : calcular1RM(s.peso, s.repeticoes);
      if (est > maior1RMSessao) maior1RMSessao = est;
    });

    estado.seriesExercicioAtual.forEach(function (s, index) {
      var est1RM = (typeof s.est1RM === 'number') ? s.est1RM : calcular1RM(s.peso, s.repeticoes);
      var ehRecorde = ehSerieTrabalho(s) && est1RM > 0 && est1RM === maior1RMSessao;
      var superaRecorde = ehSerieTrabalho(s) && estado.recordeAtual && estado.recordeAtual.rm &&
                          estado.recordeAtual.rm.valor > 0 && est1RM > estado.recordeAtual.rm.valor + 0.05;
      var corRM = ehRecorde ? 'var(--primary)' : '#e4e4e7';
      var peso1RM = ehRecorde ? '700' : '400';

      var tr = document.createElement('tr');
      tr.style.borderTop = '1px solid #27272a';
      tr.innerHTML = '<td style="padding: 10px 0;">S' + (index + 1) + '</td>' +
                     '<td style="padding: 10px 0;">' + s.peso + ' kg</td>' +
                     '<td style="padding: 10px 0;">' + s.repeticoes + '</td>' +
                     '<td style="padding: 10px 0;">' + (s.rpe || '-') + '</td>' +
                     '<td style="padding: 10px 0; color:' + corRM + '; font-weight:' + peso1RM + ';">' + est1RM.toFixed(1) + ' kg' + (ehRecorde ? ' 🏆' : '') + (superaRecorde ? ' 🔥PR' : '') + '</td>' +
                     '<td style="padding: 10px 0; font-size:0.75rem; color:#a1a1aa;">' + escaparHtml(s.observacao || '-') + '</td>' +
                     '<td style="padding: 10px 0; text-align:right;"><button type="button" style="background:transparent; border:none; color:#7c3aed; font-size:0.8rem; cursor:pointer;" onclick="app.editarSerie(' + index + ')">Editar</button></td>';
      tbody.appendChild(tr);
    });
  }

  function finalizarExercicio() {
    if (estado.seriesExercicioAtual.length === 0) {
      alert("Registre pelo menos uma série antes de finalizar o exercício.");
      return;
    }

    pararTimerExercicio();
    pararTimerDescanso();

    var exAtual = estado.exercicios[estado.indexExercicioAtual];
    var tempoFormatado = formatarTempo(estado.tempoExercicioSegundos);
    var seriesDoExercicio = estado.seriesExercicioAtual;

    var payload = {
      idRegistro: gerarIdRegistro(),
      treino: estado.rotinaAtual,
      exercicio: exAtual.exercicio,
      tempoExercicio: tempoFormatado,
      series: seriesDoExercicio
    };

    function avancarParaProximo(resumo) {
      if (resumo && resumo.novosRecordes && resumo.novosRecordes.length > 0) {
        mostrarAvisoRecorde(exAtual.exercicio, resumo.novosRecordes);
      }
      estado.resumoExerciciosFinalizados.push({
        exercicio: exAtual.exercicio,
        seriesCount: seriesDoExercicio.length,
        volume: resumo.volume,
        rpeMedio: resumo.rpeMedio,
        maior1RM: resumo.maior1RM,
        seriesData: seriesDoExercicio
      });

      estado.indexExercicioAtual++;
      salvarSessao();

      if (estado.indexExercicioAtual < estado.exercicios.length) {
        carregarExercicioAtual();
      } else {
        exibirRelatorioFinal();
      }
    }

    var resumoLocal = {
      volume: calcularVolumeExercicioCliente(seriesDoExercicio),
      rpeMedio: calcularRpeMedioCliente(seriesDoExercicio),
      maior1RM: calcularMaior1RMCliente(seriesDoExercicio)
    };

    if (!navigator.onLine) {
      FilaOffline.enfileirar('exercicio', payload);
      avancarParaProximo(resumoLocal);
      return;
    }

    mostrarLoading('Salvando exercício...');
    apiPost('salvarExercicioCompleto', payload)
      .then(function (resumoServidor) {
        ocultarLoading();
        avancarParaProximo(resumoServidor);
      })
      .catch(function (err) {
        ocultarLoading();
        console.warn('Falha ao salvar exercício online, será sincronizado depois:', err);
        FilaOffline.enfileirar('exercicio', payload);
        avancarParaProximo(resumoLocal);
      });
  }

  // CRONÔMETROS
  function iniciarTimerTreino() {
    pararTimerTreino();
    tempoInicioTreino = Date.now();
    estado.tempoTreinoSegundos = 0;
    
    document.getElementById('timer-display').classList.remove('hidden');
    var horarioInicioEl = document.getElementById('horario-inicio-display');
    if (horarioInicioEl) {
      horarioInicioEl.innerText = 'Início: ' + formatarHorario(tempoInicioTreino);
      horarioInicioEl.classList.remove('hidden');
    }
    var tempoDescansoHeaderEl = document.getElementById('tempo-descanso-header');
    if (tempoDescansoHeaderEl) tempoDescansoHeaderEl.classList.remove('hidden');
    var btnAntecipado = document.getElementById('btn-encerrar-antecipado');
    if (btnAntecipado) btnAntecipado.classList.remove('hidden');

    estado.timerTreinoId = setInterval(function () {
      var msPassados = Date.now() - tempoInicioTreino;
      estado.tempoTreinoSegundos = Math.floor(msPassados / 1000);
      document.getElementById('timer-display').innerText = formatarTempo(estado.tempoTreinoSegundos);
    }, 1000);
  }

  // ---------- RECORDES E PROGRESSO ----------

  function mostrarAvisoRecorde(exercicio, novos) {
    var partes = novos.map(function (n) {
      if (n.tipo === '1RM') return '1RM est. ' + n.valor + ' kg (antes ' + n.anterior + ')';
      if (n.tipo === 'Carga') return 'carga ' + n.valor + ' kg x ' + n.reps + ' (antes ' + n.anterior + ' kg)';
      return 'volume ' + n.valor + ' kg (antes ' + n.anterior + ')';
    });

    var aviso = document.createElement('div');
    aviso.style.cssText = 'position:fixed; left:12px; right:12px; top:12px; z-index:1000; max-width:456px; margin:0 auto;' +
      'background:var(--primary); color:#fff; padding:12px 14px; border-radius:12px; font-size:0.85rem;' +
      'font-weight:600; box-shadow:0 6px 20px rgba(0,0,0,0.5);';
    aviso.innerHTML = '🏆 Novo recorde em ' + escaparHtml(exercicio) + '!<br><span style="font-weight:500;">' +
      escaparHtml(partes.join(' · ')) + '</span>';
    document.body.appendChild(aviso);
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    setTimeout(function () { if (aviso.parentNode) aviso.parentNode.removeChild(aviso); }, 6000);
  }

  var progressoMetrica = 'rm';
  var progressoPontos = [];

  function abrirProgresso() {
    mostrarLoading('Carregando progresso...');
    Promise.all([apiGet('exerciciosComHistorico'), apiGet('recordesTodos')])
      .then(function (r) {
        ocultarLoading();
        var lista = r[0] || [];
        var select = document.getElementById('select-progresso-exercicio');
        select.innerHTML = '';
        lista.forEach(function (nome) {
          var opt = document.createElement('option');
          opt.value = nome;
          opt.innerText = nome;
          select.appendChild(opt);
        });

        renderizarTodosRecordes(r[1] || []);
        mostrarTela('tela-progresso');

        if (lista.length > 0) {
          carregarProgressoExercicio(lista[0]);
        } else {
          document.getElementById('progresso-recordes').innerHTML = textoVazio('Nenhum exercício registrado ainda.');
          document.getElementById('grafico-progresso').innerHTML = '';
        }
      })
      .catch(function (err) {
        ocultarLoading();
        alert('Não foi possível carregar o progresso (precisa de internet): ' + err.message);
      });
  }

  function textoVazio(msg) {
    return '<p style="font-size:0.85rem; color:var(--text-muted);">' + escaparHtml(msg) + '</p>';
  }

  function carregarProgressoExercicio(nome) {
    if (!nome) return;
    mostrarLoading('Carregando ' + nome + '...');
    Promise.all([
      apiGet('progressoExercicio', { exercicio: nome }),
      apiGet('recordesExercicio', { exercicio: nome }).catch(function () { return null; })
    ])
      .then(function (r) {
        ocultarLoading();
        progressoPontos = r[0] || [];
        renderizarRecordesExercicio(r[1]);
        desenharGraficoProgresso();
      })
      .catch(function (err) {
        ocultarLoading();
        alert('Erro ao carregar o exercício: ' + err.message);
      });
  }

  function selecionarMetricaProgresso(metrica) {
    progressoMetrica = metrica;
    document.querySelectorAll('#seletor-metrica .motivacao-opcao').forEach(function (btn) {
      btn.classList.toggle('selecionada', btn.dataset.metrica === metrica);
    });
    desenharGraficoProgresso();
  }

  function renderizarRecordesExercicio(rec) {
    var c = document.getElementById('progresso-recordes');
    if (!rec || !rec.rm || rec.rm.valor <= 0) {
      c.innerHTML = textoVazio('Sem recordes registrados para este exercício ainda.');
      return;
    }
    var sub = 'font-size:0.7rem; color:var(--text-muted);';
    c.innerHTML = '<div class="metrics-grid">' +
      '<div class="metric-card"><span class="label">1RM estimado</span><span class="value">' + rec.rm.valor.toFixed(1) + ' kg</span>' +
        '<span style="' + sub + '">' + rec.rm.peso + 'kg x ' + rec.rm.reps + ' · ' + escaparHtml(rec.rm.data) + '</span></div>' +
      '<div class="metric-card"><span class="label">Maior carga</span><span class="value">' + rec.carga.peso + ' kg</span>' +
        '<span style="' + sub + '">x ' + rec.carga.reps + ' reps · ' + escaparHtml(rec.carga.data) + '</span></div>' +
      '<div class="metric-card" style="grid-column: span 2;"><span class="label">Maior volume em uma sessão</span><span class="value">' +
        rec.volume.valor.toFixed(0) + ' kg</span><span style="' + sub + '">' + escaparHtml(rec.volume.data) + '</span></div>' +
      '</div>';
  }

  function renderizarTodosRecordes(lista) {
    var c = document.getElementById('progresso-todos-recordes');
    if (!lista.length) {
      c.innerHTML = textoVazio('Os recordes aparecem aqui conforme você treina.');
      return;
    }
    var html = '';
    lista.forEach(function (r) {
      html += '<div class="history-item"><span>' + escaparHtml(r.exercicio) + '</span><span>' +
        r.rm.valor.toFixed(1) + ' kg 1RM · ' + r.carga.peso + ' kg</span></div>';
    });
    c.innerHTML = html;
  }

  function desenharGraficoProgresso() {
    var c = document.getElementById('grafico-progresso');
    var cfg = {
      rm: { campo: 'rm', titulo: '1RM estimado (kg)', casas: 1 },
      volume: { campo: 'volume', titulo: 'Volume por sessão (kg)', casas: 0 },
      rpe: { campo: 'rpe', titulo: 'RPE médio', casas: 1 }
    }[progressoMetrica];

    var pontos = progressoPontos
      .filter(function (p) { return p[cfg.campo] > 0; })
      .map(function (p) {
        var d = p.data.split('-');
        return { rotulo: d[2] + '/' + d[1], valor: p[cfg.campo] };
      });

    if (pontos.length < 2) {
      c.innerHTML = textoVazio(pontos.length === 1
        ? 'Só há 1 registro até agora. O gráfico aparece a partir do segundo treino.'
        : 'Sem dados para este gráfico ainda.');
      return;
    }

    var W = 320, H = 190, mE = 40, mD = 12, mT = 14, mB = 26;
    var valores = pontos.map(function (p) { return p.valor; });
    var min = Math.min.apply(null, valores), max = Math.max.apply(null, valores);
    if (min === max) { min = min * 0.95; max = max * 1.05; }
    var folga = (max - min) * 0.1;
    min -= folga; max += folga;

    function x(i) { return mE + (i * (W - mE - mD)) / (pontos.length - 1); }
    function y(v) { return mT + (1 - (v - min) / (max - min)) * (H - mT - mB); }

    var linha = pontos.map(function (p, i) { return (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(p.valor).toFixed(1); }).join(' ');
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%; height:auto;" role="img" aria-label="' + escaparHtml(cfg.titulo) + '">';

    for (var g = 0; g <= 3; g++) {
      var vg = min + ((max - min) * g) / 3;
      svg += '<line x1="' + mE + '" x2="' + (W - mD) + '" y1="' + y(vg).toFixed(1) + '" y2="' + y(vg).toFixed(1) + '" stroke="var(--border-color)" stroke-width="1"/>' +
             '<text x="' + (mE - 5) + '" y="' + (y(vg) + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="var(--text-muted)">' + vg.toFixed(cfg.casas) + '</text>';
    }

    svg += '<path d="' + linha + '" fill="none" stroke="var(--primary)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>';
    pontos.forEach(function (p, i) {
      svg += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.valor).toFixed(1) + '" r="3.5" fill="var(--primary)"><title>' +
             escaparHtml(p.rotulo + ': ' + p.valor.toFixed(cfg.casas)) + '</title></circle>';
    });

    var passo = Math.max(1, Math.ceil(pontos.length / 5));
    pontos.forEach(function (p, i) {
      if (i % passo === 0 || i === pontos.length - 1) {
        svg += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9" fill="var(--text-muted)">' + p.rotulo + '</text>';
      }
    });
    svg += '</svg>';

    var primeiro = pontos[0].valor, ultimo = pontos[pontos.length - 1].valor;
    var delta = primeiro > 0 ? ((ultimo - primeiro) / primeiro) * 100 : 0;
    var sinal = delta >= 0 ? '+' : '';
    c.innerHTML = '<div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:6px;">' + escaparHtml(cfg.titulo) + '</div>' + svg +
      '<div style="font-size:0.8rem; margin-top:8px;">Primeiro: <strong>' + primeiro.toFixed(cfg.casas) + '</strong> → Último: <strong style="color:var(--primary);">' +
      ultimo.toFixed(cfg.casas) + '</strong> (' + sinal + delta.toFixed(1) + '%)</div>';
  }

  function formatarHorario(timestampMs) {
    var d = new Date(timestampMs);
    var h = ("0" + d.getHours()).slice(-2);
    var m = ("0" + d.getMinutes()).slice(-2);
    return h + ":" + m;
  }

  function pararTimerTreino() {
    if (estado.timerTreinoId) {
      clearInterval(estado.timerTreinoId);
      estado.timerTreinoId = null;
    }
    tempoInicioTreino = null;
  }

  function iniciarTimerExercicio() {
    pararTimerExercicio();
    tempoInicioExercicio = Date.now();
    estado.tempoExercicioSegundos = 0;
    
    estado.timerExercicioId = setInterval(function () {
      var msPassados = Date.now() - tempoInicioExercicio;
      estado.tempoExercicioSegundos = Math.floor(msPassados / 1000);
    }, 1000);
  }

  function pararTimerExercicio() {
    if (estado.timerExercicioId) {
      clearInterval(estado.timerExercicioId);
      estado.timerExercicioId = null;
    }
    tempoInicioExercicio = null;
  }

  function iniciarTimerDescanso() {
    pararTimerDescanso();
    tempoInicioDescanso = Date.now();
    estado.tempoDescansoSegundos = 0;
    document.getElementById('tempo-descanso-display').innerText = "00:00";
    document.body.classList.remove('aviso-descanso', 'alerta-descanso');

    estado.timerDescansoId = setInterval(function () {
      var msPassados = Date.now() - tempoInicioDescanso;
      estado.tempoDescansoSegundos = Math.floor(msPassados / 1000);
      
      var mins = Math.floor(estado.tempoDescansoSegundos / 60);
      var segs = estado.tempoDescansoSegundos % 60;
      var mStr = mins < 10 ? "0" + mins : mins;
      var sStr = segs < 10 ? "0" + segs : segs;
      document.getElementById('tempo-descanso-display').innerText = mStr + ":" + sStr;

      var minutosDecorridos = estado.tempoDescansoSegundos / 60;
      if (minutosDecorridos >= estado.limiteAlertaMin) {
        document.body.classList.add('alerta-descanso');
        document.body.classList.remove('aviso-descanso');
      } else if (minutosDecorridos >= estado.limiteAvisoMin) {
        document.body.classList.add('aviso-descanso');
        document.body.classList.remove('alerta-descanso');
      } else {
        document.body.classList.remove('aviso-descanso', 'alerta-descanso');
      }
    }, 1000);
  }

  function pararTimerDescanso() {
    if (estado.timerDescansoId) {
      clearInterval(estado.timerDescansoId);
      estado.timerDescansoId = null;
    }
    tempoInicioDescanso = null;
    document.body.classList.remove('aviso-descanso', 'alerta-descanso');
  }

  function formatarTempo(totalSegundos) {
    var hrs = Math.floor(totalSegundos / 3600);
    var mins = Math.floor((totalSegundos % 3600) / 60);
    var segs = totalSegundos % 60;

    var hStr = hrs < 10 ? "0" + hrs : hrs;
    var mStr = mins < 10 ? "0" + mins : mins;
    var sStr = segs < 10 ? "0" + segs : segs;

    return hStr + ":" + mStr + ":" + sStr;
  }

  // TELA DE RELATÓRIO FINAL
  function exibirRelatorioFinal() {
    pararTimerTreino();
    pararTimerDescanso();
    document.body.classList.remove('aviso-descanso', 'alerta-descanso');
    
    var btnAntecipado = document.getElementById('btn-encerrar-antecipado');
    if (btnAntecipado) btnAntecipado.classList.add('hidden');
    
    var exercicioDisplay = document.getElementById('exercicio-atual-display');
    if (exercicioDisplay) exercicioDisplay.classList.add('hidden');

    var horarioInicioEl = document.getElementById('horario-inicio-display');
    if (horarioInicioEl) horarioInicioEl.classList.add('hidden');

    var tempoDescansoHeaderEl = document.getElementById('tempo-descanso-header');
    if (tempoDescansoHeaderEl) tempoDescansoHeaderEl.classList.add('hidden');

    var tempoTotalStr = formatarTempo(estado.tempoTreinoSegundos);
    var cargaTotal = 0;
    var somaRpeGeral = 0;
    var totalSeriesGeral = 0;
    var maior1RMGeral = 0;

    var contadorRpe = 0;
    estado.resumoExerciciosFinalizados.forEach(function (ex) {
      cargaTotal += ex.volume;

      if (ex.maior1RM > maior1RMGeral) {
        maior1RMGeral = ex.maior1RM;
      }

      ex.seriesData.filter(ehSerieTrabalho).forEach(function (s) {
        totalSeriesGeral++;
        if (s.rpe > 0) {
          somaRpeGeral += s.rpe;
          contadorRpe++;
        }
      });
    });

    var rpeMedioGeral = contadorRpe > 0 ? (somaRpeGeral / contadorRpe) : 0;
    var indiceFadiga = cargaTotal * rpeMedioGeral;

    document.getElementById('relatorio-tempo').innerText = tempoTotalStr;
    document.getElementById('relatorio-carga').innerText = cargaTotal.toFixed(1) + " kg";
    document.getElementById('relatorio-volume').innerText = cargaTotal.toFixed(1) + " kg";
    document.getElementById('relatorio-rpe').innerText = rpeMedioGeral.toFixed(1);
    document.getElementById('relatorio-fadiga').innerText = indiceFadiga.toFixed(1);
    document.getElementById('relatorio-1rm').innerText = maior1RMGeral.toFixed(1) + " kg";
    document.getElementById('relatorio-exercicios').innerText = estado.resumoExerciciosFinalizados.length;
    document.getElementById('relatorio-series').innerText = totalSeriesGeral;

    renderizarSeriesDetalhadas();

    estado.dadosRelatorio = {
      idRegistro: gerarIdRegistro(),
      nomeTreino: estado.rotinaAtual,
      academia: estado.academiaAtual,
      tempoTotal: tempoTotalStr,
      cargaTotal: cargaTotal,
      volume: cargaTotal,
      rpeMedio: rpeMedioGeral,
      indiceFadiga: indiceFadiga,
      maior1RM: maior1RMGeral,
      numeroExercicios: estado.resumoExerciciosFinalizados.length,
      numeroSeries: totalSeriesGeral
    };

    Sugestoes.preencherDatalist('lista-academias', WORKOUT_ACADEMIAS_KEY);

    relatorioPendente = true;
    mostrarTela('tela-relatorio');
  }

  function renderizarSeriesDetalhadas() {
    var container = document.getElementById('relatorio-series-detalhe');
    if (!container) return;

    if (estado.resumoExerciciosFinalizados.length === 0) {
      container.innerHTML = '<p style="font-size:0.85rem; color:var(--text-muted);">Nenhuma série registrada.</p>';
      return;
    }

    var html = '';
    estado.resumoExerciciosFinalizados.forEach(function (ex) {
      html += '<div class="relatorio-exercicio-bloco">';
      html += '<div class="relatorio-exercicio-nome">' + escaparHtml(ex.exercicio) + '</div>';

      ex.seriesData.forEach(function (s, i) {
        var est1RM = (typeof s.est1RM === 'number') ? s.est1RM : calcular1RM(s.peso, s.repeticoes);
        var obsText = s.observacao ? ' — ' + escaparHtml(s.observacao) : '';
        html += '<div class="relatorio-serie-linha">' +
                  '<span>S' + (i + 1) + ': ' + s.peso + 'kg x ' + s.repeticoes + ' (RPE ' + (s.rpe || '-') + ')' + obsText + '</span>' +
                  '<span>1RM ' + est1RM.toFixed(1) + 'kg</span>' +
                '</div>';
      });

      html += '</div>';
    });

    container.innerHTML = html;
  }

  function finalizarTreino() {
    var obsGeral = document.getElementById('input-obs-geral').value;
    estado.dadosRelatorio.observacaoGeral = obsGeral;

    var relatorio = estado.dadosRelatorio;

    function concluirNaTela() {
      relatorioPendente = false;
      WorkoutCache.limpar();
      SessaoCache.limpar();

      document.getElementById('timer-display').classList.add('hidden');
      document.getElementById('app-title').innerText = "Workout Logger";
      var exercicioDisplay = document.getElementById('exercicio-atual-display');
      if (exercicioDisplay) exercicioDisplay.classList.add('hidden');
      var tempoDescansoHeaderElConcluir = document.getElementById('tempo-descanso-header');
      if (tempoDescansoHeaderElConcluir) tempoDescansoHeaderElConcluir.classList.add('hidden');
      mostrarTela('tela-menu');
    }

    if (!navigator.onLine) {
      FilaOffline.enfileirar('treino', relatorio);
      alert("Sem internet no momento — o treino foi salvo no aparelho e será enviado pra planilha assim que a conexão voltar.");
      concluirNaTela();
      return;
    }

    mostrarLoading('Salvando treino completo...');
    apiPost('finalizarTreino', relatorio)
      .then(function () {
        ocultarLoading();
        alert("Treino registrado com sucesso!");
        concluirNaTela();
      })
      .catch(function (err) {
        ocultarLoading();
        console.warn('Falha ao salvar treino online, será sincronizado depois:', err);
        FilaOffline.enfileirar('treino', relatorio);
        alert("Não consegui conectar agora — o treino foi salvo no aparelho e será enviado assim que a conexão voltar.");
        concluirNaTela();
      });
  }

  function toggleAquecimento() {
    estado.isAquecimento = !estado.isAquecimento;
    var btn = document.getElementById('btn-aquecimento');
    if (!btn) return;
    
    if (estado.isAquecimento) {
      btn.style.borderColor = '#f59e0b';
      btn.style.color = '#f59e0b';
      btn.style.background = 'rgba(245, 158, 11, 0.1)';
    } else {
      btn.style.borderColor = '#3f3f46';
      btn.style.color = '#a1a1aa';
      btn.style.background = 'transparent';
    }
  }

  window.onload = function () {
    app.init();
    WorkoutCache.restaurar();
  };

  document.addEventListener('input', function(e) {
    WorkoutCache.salvar();
  });

  document.addEventListener('change', function(e) {
    WorkoutCache.salvar();
  });

  return {
    init: init,
    salvarSerie: salvarSerie,
    editarSerie: editarSerie,
    cancelarEdicaoSerie: cancelarEdicaoSerie,
    finalizarExercicio: finalizarExercicio,
    finalizarTreino: finalizarTreino,
    toggleAquecimento: toggleAquecimento,
    confirmarEncerrarTreino: confirmarEncerrarTreino,
    selecionarExercicio: selecionarExercicio,
    exercicioAnterior: exercicioAnterior,
    escolherRotina: escolherRotina,
    confirmarInicioTreino: confirmarInicioTreino,
    atualizarPreview1RM: atualizarPreview1RM,
    abrirCronometroDescanso: abrirCronometroDescanso,
    fecharCronometroDescanso: fecharCronometroDescanso,
    selecionarMotivacao: selecionarMotivacao,
    salvarCardio: salvarCardio,
    mudarMesCalendario: mudarMesCalendario,
    mostrarTela: mostrarTela,
    abrirProgresso: abrirProgresso,
    carregarProgressoExercicio: carregarProgressoExercicio,
    selecionarMetricaProgresso: selecionarMetricaProgresso,
    isTreinoAtivo: isTreinoAtivo
  };
})();
