<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\EditBook;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\SubjectRef;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class EditBookEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.edit',
            method: 'PATCH',
            path: '/books/{book_id}',
            handler: EditBookHandler::class,
            input: EditBookInput::class,
            agent: Agent::write('Change book {/params/book_id}'),
            scopes: ['books:write'],
            paramsSchema: 'books.edit.params.json',
            bodySchema: 'books.edit.body.json',
            bodyRequired: true,
            contentTypes: ['application/merge-patch+json', 'application/json'],
            responses: [200 => 'Book.json'],
            proposalSchema: 'Proposal.json',
            ifMatch: true,
            subject: new SubjectRef('book', 'book_id'),
        );
    }
}
