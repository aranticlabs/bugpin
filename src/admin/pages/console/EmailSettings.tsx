import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { EmailTemplates } from './EmailTemplates';
import { LegalFooter } from './LegalFooter';
import { SMTP } from './SMTP';

export function EmailSettings() {
  // Both tabs stay mounted so unsaved edits survive switching tabs.
  return (
    <Tabs defaultValue="smtp" className="space-y-6">
      <TabsList>
        <TabsTrigger value="smtp">SMTP</TabsTrigger>
        <TabsTrigger value="templates">Templates</TabsTrigger>
      </TabsList>
      <TabsContent value="smtp" forceMount className="mt-0 space-y-6">
        <SMTP />
        <LegalFooter />
      </TabsContent>
      <TabsContent value="templates" forceMount className="mt-0">
        <EmailTemplates />
      </TabsContent>
    </Tabs>
  );
}
