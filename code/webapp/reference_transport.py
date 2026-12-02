import json,threading
from urllib.request import Request,urlopen
from urllib.error import HTTPError,URLError
BASE="https://api.deepseek.com"
class AgentError(Exception):
    pass


def request_api(key, path, payload=None):
    request = Request(BASE + path, data=None if payload is None else json.dumps(payload).encode(),
                      headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
    try:
        with urlopen(request, timeout=60) as response:
            return json.load(response)
    except HTTPError as error:
        messages = {401: '分析服务认证失败，请检查服务端配置。', 402: '分析服务账户余额不足。',
                    429: '请求频率受限，请稍后重试。'}
        raise AgentError(messages.get(error.code, f'分析服务请求失败（HTTP {error.code}）。')) from None
    except (URLError, TimeoutError):
        raise AgentError('分析服务连接超时或网络不可用，请重试。') from None


def definition(name, description, properties=None, required=None):
    return {'type': 'function', 'function': {'name': name, 'description': description,
            'parameters': {'type': 'object', 'properties': properties or {},
                           'required': required or [], 'additionalProperties': False}}}


class Agent:
    def __init__(self,key):
        self.key="";self.model="";self.models=[];self.lock=threading.Lock();self.transport=request_api
        self.configure(key)

    def status(self):
        return {"configured":bool(self.key and self.model)}

    def configure(self, key, model=''):
        key = key.strip()
        if not key or len(key) > 512 or any(c.isspace() for c in key):
            raise AgentError('请填写有效的 DeepSeek API Key。')
        result = self.transport(key, '/models')
        models = [v['id'] for v in result.get('data', []) if isinstance(v.get('id'), str)]
        if not models:
            raise AgentError('账户未返回可用模型。')
        chosen = model if model in models else ('deepseek-v4-pro' if 'deepseek-v4-pro' in models else ('deepseek-flash' if 'deepseek-flash' in models else models[0]))
        with self.lock:
            self.key, self.models, self.model = key, models, chosen
        return self.status()