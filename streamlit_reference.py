"""Streamlit demonstration of author pretrained spatial ecotype predictions."""
from pathlib import Path
import os
import sys
import streamlit as st
import streamlit.components.v1 as components

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'code/webapp'))
from reference_service import ReferenceService
from reference_assistant import OfficialAssistant
from reference_transport import Agent, AgentError


@st.cache_resource(show_spinner=False)
def service(release='paper-abundance-3'):
    return ReferenceService()


@st.cache_resource(show_spinner=False)
def assistant(key, release='paper-abundance-3'):
    return OfficialAssistant(service(release), Agent(key))


def main():
    st.set_page_config(page_title='ImmuNiche', page_icon='◈', layout='wide', initial_sidebar_state='collapsed')
    st.markdown('<style>.block-container{padding:0!important;max-width:none!important}[data-testid=stHeader]{height:0;background:transparent}[data-testid=stToolbar],footer{display:none!important}iframe{border:0}</style>', unsafe_allow_html=True)
    try:
        key = str(st.secrets.get('DEEPSEEK_API_KEY', '') or st.secrets.get('deepseek', {}).get('api_key', '') or os.environ.get('DEEPSEEK_API_KEY', ''))
    except FileNotFoundError:
        key = os.environ.get('DEEPSEEK_API_KEY', '')
    current = service('paper-abundance-3')
    component = components.declare_component('immuniche_reference_v1', path=str(ROOT / 'code/reference_ui'))
    request = component(bootstrap={'/api/agent/status': {'configured': bool(key)}}, reply=st.session_state.get('reference_reply'), default=None, key='reference_view')
    if isinstance(request, dict) and request.get('id') and request['id'] != st.session_state.get('reference_processed'):
        try:
            if len(str(request)) > 262144:
                raise ValueError('请求过长')
            result = {'data': current.route(request, lambda: assistant(key, 'paper-abundance-3'))}
        except (ValueError, KeyError, TypeError, AgentError) as error:
            result = {'data': {'error': str(error)}, 'status': 400}
        except Exception:
            result = {'data': {'error': '分析服务暂时不可用，请重试。'}, 'status': 500}
        st.session_state['reference_processed'] = request['id']
        st.session_state['reference_reply'] = {'id': request['id'], **result}
        st.rerun()


if __name__ == '__main__':
    main()
