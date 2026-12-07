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
    el.
