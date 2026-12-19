import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('prep_mcp',Path(__file__).parents[1]/'tools'/'preparation_mcp.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class MCPTest(unittest.TestCase):
 def test_protocol_and_write_use_same_api_with_version(self):
  bridge=m.Bridge('http://127.0.0.1:8829')
  self.assertIn('tools',bridge.dispatch({'method':'initialize'})['capabilities'])
  self.assertEqual(len(bridge.dispatch({'method':'tools/list'})['tools']),8)
  with patch.object(bridge,'api',return_value={'etag':'new'}) as call:
   result=bridge.call('save_analysis',{'exam_id':'test','etag':'current','analysis':{'total':'100'}})
   self.assertEqual(result['etag'],'new');self.assertEqual(call.call_args.args[1]['etag'],'current');self.assertEqual(call.call_args.args[1]['action'],'analysis')
 def test_reject_remote_service_and_unrelated_file(self):
  with self.assertRaises(ValueError):m.Bridge('https://example.com')
  bridge=m.Bridge('http://localhost:8829')
  with patch.object(bridge,'api',return_value={'materials':[]}):
   result=bridge.dispatch({'method':'tools/call','params':{'name':'read_material','arguments':{'exam_id':'test','material_id':'other'}}})
  self.assertTrue(result['isError'])
  self.assertTrue(bridge.dispatch({'method':'tools/call','params':{'name':'save_analysis','arguments':{}}})['isError'])
# The CLI can be running before or after the native desktop service.
 def test_desktop_discovery_requires_valid_local_port_and_health(self):
  import tempfile
  from unittest.mock import MagicMock
  opener=MagicMock()
  with tempfile.TemporaryDirectory() as directory:
   path=Path(directory)/'desktop.port'
   with patch.object(m,'desktop_port_file',return_value=path):
    for value in ('999','65536','test','1234/anything',''):
     path.write_text(value)
     with self.assertRaises(ValueError):m.desktop_url(opener)
    opener.open.assert_not_called()
    path.write_text('32901')
    body=opener.open.return_value.__enter__.return_value
    body.read.return_value=b'{}'
    with self.assertRaises(ValueError):m.desktop_url(opener)
    body.read.return_value=b'{"ready":true,"app":"ai-xue"}'
    self.assertEqual(m.desktop_url(opener),'http://127.0.0.1:32901')
 def test_exam_logistics_not_in_mcp_context(self):
  bridge=m.Bridge('http://127.0.0.1:8829')
  row={'seat':'synthetic','area':'synthetic','entrance':'synthetic','course':'TEST'}
  with patch.object(bridge,'api',return_value={'exams':[row]}):
   self.assertEqual(bridge.call('list_exams',{})['exams'],[{'course':'TEST'}])
  with patch.object(bridge,'api',return_value={'exam':row}):
   self.assertEqual(bridge.call('get_exam',{'exam_id':'test'})['exam'],{'course':'TEST'})
  with patch.object(bridge,'api',return_value={'exams':[row],'calendar':{'events':[row]},'etag':'new'}):
   result=bridge.call('select_notes',{'exam_id':'test','etag':'old','notes':[]})
   self.assertEqual(result,{'exams':[{'course':'TEST'}],'calendar':{'events':[{'course':'TEST'}]},'etag':'new'})
