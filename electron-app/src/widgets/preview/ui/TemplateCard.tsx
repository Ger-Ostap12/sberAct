// Выбранный шаблон и его поля: чем документ будет заполнен.
import React from 'react';
import {
  Box,
  Card,
  CardContent,
  Chip,
  Divider,
  Grid,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Typography,
} from '@mui/material';
import DocumentIcon from '@mui/icons-material/Description';
import type { TemplateType } from '@shared/api';

interface Props {
  selectedTemplate: TemplateType;
  fieldValue: (name: string) => string;
}

export const TemplateCard: React.FC<Props> = ({ selectedTemplate, fieldValue }) => (
  <Grid item xs={12} md={3}>
    <Card>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Выбранный шаблон
        </Typography>

        <Box sx={{ mb: 2 }}>
          <Chip label={selectedTemplate.category} color="primary" size="small" sx={{ mb: 1 }} />
          <Typography variant="body1" fontWeight="medium">
            {selectedTemplate.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {selectedTemplate.description}
          </Typography>
        </Box>

        <Divider sx={{ my: 2 }} />

        <Typography variant="body2" color="text.secondary" gutterBottom>
          Поля шаблона:
        </Typography>

        <List dense>
          {selectedTemplate.fields.map((field) => (
            <ListItem key={field.name} sx={{ py: 0.5 }}>
              <ListItemIcon sx={{ minWidth: 32 }}>
                <DocumentIcon fontSize="small" color="primary" />
              </ListItemIcon>
              <ListItemText
                primary={field.label}
                secondary={fieldValue(field.name)}
                primaryTypographyProps={{ variant: 'body2', fontWeight: 'medium' }}
                secondaryTypographyProps={{ variant: 'body2' }}
              />
            </ListItem>
          ))}
        </List>
      </CardContent>
    </Card>
  </Grid>
);
